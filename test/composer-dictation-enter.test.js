/* node test/composer-dictation-enter.test.js — ENTER ON WORDS THAT ARE STILL BEING HEARD SENDS THEM, ONCE (0.17 review of B10, 2026-12-21).

   THE BUG. Enter on dictated words only stopped the mic and left the rest to the transcription. When that came back empty or
   failed nothing was sent and the box was emptied; a file in the box stayed behind; typing on sent the words twice; opening
   another chat called the message off.

   From that Enter on the words and the files are one message of that chat, waiting for its last words. It goes when they are in, or
   with the words that were shown when no more come. The real COMMS page and voice.js run here (test/helpers/chat-rig.js); what is
   checked is what the station was asked, and what is on screen. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

const SHOWN = 'book the venue', WHOLE = 'book the venue for the twelfth';
(async () => {
  // (a run with no chat of its own is the station naming the session)
  const said = p => p.station.runs.filter(r => r.chat).map(r => [r.agent, r.said].concat(r.files.length ? [r.files.map(f => f.replace(/^uploads\/\d+-/, ''))] : []));
  const steered = p => p.station.asked.filter(a => a.route === '/api/run/steer' && a.body).map(a => a.body.message.text);
  // NOVA's chat is open and SHOWN is in the box while you talk
  const talking = async before => {
    const p = await open(), nova = p.chat('Numbers', 'agent'), mira = p.chat('Trip', 'mira'), mic = p.document.getElementById('chat-mic');
    await p.go(nova); if (before) await before(p, nova);
    mic.click(); p.mic().hear(SHOWN); await p.settle();
    return { p, nova, mira, mic };
  };
  const enter = async p => { p.press('Enter'); await p.settle(); };

  { // the words are in: the whole of them goes, and until then the message waits where every waiting message does
    const { p } = await talking();
    await enter(p);
    A.eq([said(p), p.box()], [[], ''], 'the words have left the box, and nothing is sent before the rest of them is heard');
    A.ok(p.pills().length === 1 && p.pills()[0].includes(SHOWN), 'the message is in the waiting strip: ' + p.pills());
    await p.mic().finish(WHOLE);
    A.eq([said(p), p.box(), p.pills()], [[['agent', WHOLE]], '', []], 'the whole of it goes, once');
    await p.station.runs[0].end('done'); p.press('ArrowUp');
    A.eq(p.box(), WHOLE, '↑ brings it back like a typed one');
  }

  // no more words come: the ones that were shown go
  const endings = {
    'the transcription comes back empty': m => m.finish(''),
    'it ends without an answer': m => { m.on = false; m.onend(); },
    'a network error, and no end': m => m.onerror({ error: 'network' }),
    'a network error, then the end with half of it': m => { m.onerror({ error: 'network' }); return m.finish('book'); },
    'nothing was made out': m => { m.onerror({ error: 'no-speech' }); m.on = false; m.onend(); },
    'the mic is taken away': (m, p) => p.Voice.endSession('voice_off'),
    'no answer at all': (m, p) => p.ring(30000)
  };
  for (const [how, end] of Object.entries(endings)) {
    const { p } = await talking();
    await enter(p); await end(p.mic(), p); await p.settle();
    A.eq([said(p), p.box(), p.pills()], [[['agent', SHOWN]], '', []], how + ': what was on screen goes, once');
    await p.mic().finish(WHOLE); await p.settle();
    A.eq([said(p).length, steered(p), p.box()], [1, [], ''], how + ': words that come later are not a second message');
    p.close();
  }

  // no Enter, and no words come of the take: what was shown stays in the box, unsent, as a draft of yours (12-23: an empty result cleared it)
  const empty = {
    'you end the take, and it comes back empty': (m, p, mic) => { mic.click(); return m.finish(''); },
    'a network error, then the end': m => { m.onerror({ error: 'network' }); return m.finish(''); },
    'nothing was made out': m => { m.onerror({ error: 'no-speech' }); return m.finish(''); }
  };
  for (const [how, end] of Object.entries(empty)) {
    const { p, nova, mic } = await talking();
    await end(p.mic(), p, mic); await p.settle();
    A.eq([said(p), p.box(), p.pills()], [[], SHOWN, []], how + ', no Enter: the words stay in the box');
    const again = await p.reopen(); await again.go(nova.id);
    A.eq(again.box(), SHOWN, how + ', no Enter: also after a restart'); again.close();
  }
  { // the next take is a message of its own, and leaves that draft alone
    const { p, mic } = await talking();
    mic.click(); await p.mic().finish(''); await p.settle(); mic.click(); await p.settle();
    p.mic().hear('and the'); A.eq(p.box(), SHOWN, 'the next take does not write over it');
    mic.click(); await p.mic().finish('and the letters'); await p.settle();
    A.eq([said(p).map(x => x[1]), p.box()], [['and the letters'], SHOWN], 'nor take it along');
  }

  { // a file in the box goes with the words, and the message counts as typed by you
    const { p } = await talking(p => p.attach('plan.txt'));
    const typed = []; p.ctx.PitchStore = { handoffPending: () => true, noteCommsTask: t => { typed.push(t); return true; } };
    await enter(p);
    A.eq([p.files(), p.pills().map(t => /1 file/.test(t) && !/uploading/.test(t))], [[], [true]], 'the file waits with them');
    await p.mic().finish('please write a summary of this file');
    A.eq([said(p), p.files()], [[['agent', 'please write a summary of this file', ['plan.txt']]], []], 'and goes with them');
    A.eq(typed, ['please write a summary of this file'], 'a dictated first task completes the hand-off, as a typed one does');
  }
  { // …also one that is still uploading when the words are in
    const { p } = await talking();
    const free = p.station.hold('/api/attachments'); p.paste('big.zip'); await p.settle();
    await enter(p); await p.mic().finish(WHOLE);
    A.eq([said(p), p.pills().map(t => t.includes(WHOLE) && /uploading 1 file/.test(t))], [[], [true]], 'it waits for its file');
    await free();
    A.eq(said(p), [['agent', WHOLE, ['big.zip']]], 'and goes with it');
  }

  { // you type on: that is the next message
    const { p } = await talking();
    await enter(p); p.type('and invite Sam');
    p.mic().hear(WHOLE); A.eq(p.box(), 'and invite Sam', 'the box is yours: the mic writes nothing in it any more');
    await p.mic().finish(WHOLE);
    A.eq([said(p), p.box()], [[['agent', WHOLE]], 'and invite Sam'], 'the words go, what you typed stays');
    await p.send(); A.eq([said(p).length, steered(p)], [1, ['and invite Sam']], 'and goes on its own, without the words before it');
  }
  { // two in a row keep their order
    const { p } = await talking();
    await enter(p); await p.send('and invite Sam');
    A.eq(said(p), [], 'a typed message does not overtake it');
    await p.mic().finish(WHOLE);
    A.eq([said(p), p.pills().length], [[['agent', WHOLE]], 1], 'the dictated one goes first');
    await p.station.runs[0].end('done');
    A.eq([said(p), p.pills(), p.box()], [[['agent', WHOLE], ['agent', 'and invite Sam']], [], ''], 'then the typed one');
  }

  { // another chat is opened before the last words are in
    const { p, nova, mira } = await talking(p => p.attach('plan.txt'));
    await enter(p); await p.go(mira);
    A.eq([said(p), p.station.runs[0].chat === nova.id], [[['agent', SHOWN, ['plan.txt']]], true], 'what you saw goes to its own agent, in its own chat');
    A.eq([p.box(), p.files(), p.toasts], ['', [], []], 'and nothing of it is in the other chat');
    await p.mic().finish(WHOLE); await p.go(nova);
    A.eq([said(p).length, p.box(), steered(p)], [1, '', []], 'once');
  }
  for (const [how, leave] of Object.entries({ '+ New chat': p => p.App.newWorkstream(), 'the chat is archived': (p, w) => p.App.archiveSession(w.id, true) })) {
    const { p, nova } = await talking();
    await enter(p); await leave(p, nova); await p.settle();
    A.eq(p.station.runs.map(r => [r.agent, r.chat === nova.id, r.said]), [['agent', true, SHOWN]], how + ': it has gone in the chat it was said in');
  }

  { // a run is working (it started after the mic did): the words join it
    const p = await open(), nova = p.chat('Numbers', 'agent'), mic = p.document.getElementById('chat-mic');
    await p.go(nova); mic.click(); await p.send('read the report'); p.mic().hear(SHOWN);
    await enter(p); A.eq([steered(p), p.pills().length], [[], 1], 'a dictated note to a working agent waits for its last words too');
    await p.mic().finish(WHOLE); A.eq([said(p).length, steered(p)], [1, [WHOLE]], 'and joins the task');
  }
  { // STOP while it waits: it is back in the box, like every waiting message
    const p = await open(), nova = p.chat('Numbers', 'agent'), mic = p.document.getElementById('chat-mic');
    await p.go(nova); mic.click(); await p.send('read the report'); p.mic().hear(SHOWN); await enter(p);
    p.Chat.stopActive(); await p.settle();
    A.eq([p.box(), p.pills()], [SHOWN, []], 'after STOP the words are in the message box');
    await p.mic().finish(WHOLE);
    A.eq([said(p).length, steered(p), p.box()], [1, [], SHOWN], 'and are not sent behind your back');
  }
  { // its ✕ takes it back; Enter again sends it as it is
    const { p } = await talking(p => p.attach('plan.txt'));
    await enter(p); p.document.querySelector('#chat-queued .queued-x').click(); await p.settle();
    A.eq([p.box(), p.files(), p.pills()], [SHOWN, ['plan.txt'], []], '✕ puts the words and the file back');
    await enter(p); await p.mic().finish(WHOLE);
    A.eq(said(p), [['agent', SHOWN, ['plan.txt']]], 'sent again, it goes once');
  }

  { // the agent is waiting for an answer: the words are the answer
    const p = await open(), nova = p.chat('Numbers', 'agent'), mic = p.document.getElementById('chat-mic');
    const answers = () => p.station.asked.filter(a => a.route === '/api/consent/answer').map(a => a.body.answer);
    await p.go(nova); mic.click(); await p.send('plan the launch');
    await p.station.runs[0].line('permission.prompt', { promptId: 'p1', tool: 'brief.ask', argsSummary: JSON.stringify({ question: 'Which colour?', mode: 'conversation' }) });
    p.mic().hear('the blue'); await enter(p); A.eq(answers(), [], 'half an answer is not given');
    await p.mic().finish('the blue one');
    A.eq([answers(), steered(p), p.pills()], [['the blue one'], [], []], 'the whole of it answers the question');
  }
  { // a group: it goes to the group with its file, and one that is refused is back in the box
    const { p, nova } = await talking(async (p, w) => { await p.GroupChat.addAgents(w, ['mira']); await p.go(w); await p.attach('plan.txt'); });
    const g = () => p.station.groups.get(nova.id), mine = () => g().messages.filter(m => m.author === 'user' && m.content !== 'hello').map(m => [m.content, m.artifactIds.length]);
    await enter(p); A.eq(p.box(), '', 'the words have left the box');
    await p.mic().finish(WHOLE); A.eq([mine(), said(p), p.files()], [[[WHOLE, 1]], [], []], 'the group has the words and the file');
    p.document.getElementById('chat-mic').click(); p.mic().hear(SHOWN); await enter(p);
    p.station.refuse.set('/api/groups send', { status: 409, body: { ok: false, error: 'busy' } });
    await p.mic().finish(WHOLE); A.eq([p.box(), mine().length, p.pills()], [WHOLE, 1, []], 'refused: the words are back in its box');
  }

  { // words that are for StarNet: a command runs, the spoken exit ends voice mode, and neither reaches the agent
    const p = await open(), nova = p.chat('Numbers', 'agent'); await p.go(nova);
    p.document.getElementById('chat-mic').click(); p.mic().hear('/help'); await enter(p); await p.mic().finish('/help');
    A.eq([said(p), p.pills()], [[], []], 'a command is not a message');
    A.ok(p.lines().filter(t => /\/help|commands/i.test(t)).length > 0, 'it runs: ' + p.lines().slice(-1));
    { // a command you dictate runs with all of its words, or not at all
      const dictate = async (shown, before) => {
        const q = await open(), w = q.chat('Numbers', 'agent'), other = q.chat('Trip', 'mira'); await q.go(w);
        q.document.getElementById('chat-mic').click(); q.mic().hear(shown); await enter(q);
        A.eq([q.box(), said(q), !!w.goalLoop], ['', [], false], 'a dictated command waits for its last words');
        if (before) await before(q, other); return { q, w };
      };
      const GOAL = '/goal tidy my downloads', ALL = GOAL + ' but delete nothing';
      { const { q, w } = await dictate(GOAL); await q.mic().finish(ALL); await q.settle(); A.eq([w.goalLoop && w.goalLoop.goal, q.box()], [ALL.slice(6), ''], 'the goal is all of what you said'); }
      { const { q, w } = await dictate(GOAL); await q.mic().finish(''); await q.settle(); A.eq([!!w.goalLoop, q.box()], [false, GOAL], 'no more words come: half a command does not run, it is back in the box'); }
      { const { q, w } = await dictate(GOAL, q => { q.type('wait'); }); await q.mic().finish(ALL); await q.settle(); A.eq([!!w.goalLoop, q.box()], [false, ALL + '\nwait'], 'you typed on: the command is back in the box, ahead of that'); }
      { const { q, w } = await dictate(GOAL, (q, other) => q.go(other)); await q.settle(); A.eq([!!w.goalLoop, q.box()], [false, ''], 'another chat was opened: no goal starts in either'); await q.go(w); A.ok(q.box().startsWith(GOAL), 'and the command waits in its own chat: ' + q.box()); }
    }
    for (const heard of ['stop voice mode', '']) {
      const q = await open(), w = q.chat('Numbers', 'agent'); await q.go(w); await q.attach('plan.txt');
      q.Voice.toggleVoiceMode(); await q.settle(); q.mic().hear('stop voice mode'); await enter(q);
      await q.mic().finish(heard); await q.settle();
      A.eq([said(q), q.box(), q.pills(), q.files(), q.Voice.inVoiceMode()], [[], '', [], ['plan.txt'], false], 'the spoken exit (' + (heard || 'as shown') + ') ends voice mode and leaves your file');
    }
  }

  { // a setup question: the answer is all of what you said, once, for the question that was asked
    const setup = async ask => {
      const p = await open(), nova = p.chat('Numbers', 'agent'), got = []; await p.go(nova);
      p.Chat.beginInterview(t => { got.push(t); }, {}); if (ask) ask(p, got);
      p.document.getElementById('chat-mic').click(); p.mic().hear(SHOWN); await enter(p);
      A.eq([got, p.box()], [[], ''], 'setup: half an answer is not given');
      return { p, got };
    };
    { const { p, got } = await setup(); await p.mic().finish(WHOLE); A.eq([got, p.box(), said(p)], [[WHOLE], '', []], 'setup: the whole answer reaches the question, not the agent'); }
    { const { p, got } = await setup(); await p.mic().finish(''); A.eq([got, p.box(), said(p)], [[SHOWN], '', []], 'setup: no more words come: the shown ones are the answer'); }
    { // StarNet dies while the last words are waited for: the ones that were shown are back in the box after the restart, and it says why
      const { p } = await setup(); await p.sleep(100);
      const q = await open({ disk: new Map(p.disk), station: p.station });
      A.eq([q.box(), q.log().split('Your message was not sent').length - 1, said(q)], [SHOWN, 1, []], 'setup: closed while it waits: the answer is not lost');
    }
    { // and once the answer was given nothing of it is a draft
      const { p, got } = await setup(); await p.mic().finish(WHOLE); await p.sleep(100);
      const q = await open({ disk: new Map(p.disk), station: p.station });
      A.eq([got, q.box()], [[WHOLE], ''], 'setup: an answer that was given does not come back');
    }
    const next = {
      'the setup was left': p => p.Chat.endInterview(),
      'another setup asks': (p, got) => p.Chat.beginInterview(t => got.push('other: ' + t), {}),
      'a choice was tapped and the next question is here': p => { p.document.querySelector('#chat-log .choice').click(); p.Chat.choices([{ label: 'later' }], () => {}); },
      'the panel went on to its next question': p => { p.ctx.Dialogue.now = {}; }
    };
    for (const [how, change] of Object.entries(next)) {
      const { p, got } = await setup(p => { p.Chat.choices([{ label: 'yes' }], () => {}); const now = {}; p.ctx.Dialogue = Object.assign({}, p.ctx.Dialogue, { now, asking() { return this.now; } }); });
      change(p, got); await p.settle(); await p.mic().finish(WHOLE); await p.settle();
      A.eq([got, p.box(), said(p)], [[], WHOLE, []], 'setup: ' + how + ': the words answer nothing else and are back in the box');
    }
  }

  { // StarNet is closed while it waits: the message is back in its chat, not sent
    let { p } = await talking(p => p.attach('plan.txt'));
    await enter(p); p = await p.reopen();
    A.eq([p.box(), p.files(), said(p)], [SHOWN, ['plan.txt'], []], 'words and file are in the box');
    A.ok(p.lines().some(t => t.includes('Your message was not sent — it is back in the message box.')), 'and a line says so: ' + p.lines().slice(-1));
  }
  A.report('composer-dictation-enter');
})().catch(e => { console.error('FAIL: composer-dictation-enter threw — ' + (e && e.stack || e)); process.exit(1); });
