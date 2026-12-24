/* node test/composer-refused.test.js — WHAT DID NOT GO COMES BACK TO THE CHAT IT WAS WRITTEN IN (0.17 review B7, 2026-12-21).

   THE BUG. A message leaves the box when you press Enter, and the station's no can come a moment later. By then another
   agent's chat may be open: a refused message or answer was then lost, and a slash command (/queue call the bank) or a steering
   note was carried out in the chat on screen, so its words went to another agent.

   The real COMMS page runs here (test/helpers/chat-rig.js) over the station's own slash registry; every answer is held back
   while the chat changes. What is checked is which agent the station was asked to run, and where the words are after. */
'use strict';
const A = require('./_assert.js');
const { open, makeStation } = require('./helpers/chat-rig.js');

(async () => {
  const runs = p => p.station.runs.map(r => [r.agent, r.said]);
  const pair = async opts => { const p = await open(opts); return { p, nova: p.chat('Numbers', 'agent'), mira: p.chat('Trip', 'mira') }; };
  const BACK = 'Your message was not sent — it is back in the message box of “Numbers”.';
  // a question NOVA is waiting on, live
  const asked = async p => { await p.send('plan the launch'); await p.station.runs[0].line('permission.prompt', { promptId: 'p1', tool: 'brief.ask', argsSummary: JSON.stringify({ question: 'Which colour?', mode: 'conversation' }) }); };

  { // an answer the station does not take, after you opened another chat
    const { p, nova, mira } = await pair();
    await p.go(nova); await asked(p);
    p.station.refuse.set('/api/consent/answer', { status: 409, body: { ok: false } });
    const answer = p.station.hold('/api/consent/answer');
    await p.send('the blue one'); await p.go(mira); p.type('for mira'); await answer();
    A.eq(p.box(), 'for mira', 'the other chat\'s box is not touched');
    A.eq(p.toasts.map(t => [t.text, t.go]).pop(), [BACK, { ws: nova.id }], 'a notice says where the answer is, and opens that chat');
    await p.go(nova); A.eq(p.box(), 'the blue one', 'the answer is back in its own chat');
    A.eq(runs(p), [['agent', 'plan the launch']], 'and was not sent to anyone as a message');
  }

  { // the same, and you went on typing in that chat
    const { p, nova } = await pair();
    await p.go(nova); await asked(p);
    p.station.refuse.set('/api/consent/answer', { status: 409, body: { ok: false } });
    const answer = p.station.hold('/api/consent/answer'), before = p.toasts.length;
    await p.send('the blue one'); p.type('and a logo'); await answer();
    A.eq(p.box(), 'the blue one\nand a logo', 'the answer comes back ahead of what you typed since');
    A.eq(p.toasts.length, before, 'in plain sight: no notice');
  }

  { // a station that takes no second task for that agent (an older one): the words and the file come back
    const { p, nova, mira } = await pair();
    await p.go(nova); await p.attach('salary.csv'); await p.send('add these up');
    await p.go(mira); p.type('for mira');
    await p.station.runs[0].line('agent.run.error', { message: 'That agent is already running a task — one run at a time per agent.' });
    await p.station.runs[0].end('', 'error');
    A.eq([p.box(), p.files()], ['for mira', []], 'the other chat\'s box is not touched');
    await p.go(nova); A.eq([p.box(), p.files()], ['add these up', ['salary.csv']], 'both are back in their own chat');
  }

  { // a slash command still on its way when the chat changes
    const { p, nova, mira } = await pair();
    await p.go(nova);
    const answer = p.station.hold('/api/slash/dispatch');
    await p.send('/routine call the bank'); await p.go(mira); p.type('for mira'); await answer();
    A.eq(runs(p), [], 'it is not carried out in the chat you opened: no other agent is given its words');
    A.eq(p.box(), 'for mira', 'whose box is not touched');
    A.eq(p.toasts.map(t => t.text).pop(), BACK, 'a notice says where it is');
    await p.go(nova); A.eq(p.box(), '/routine call the bank', 'back in its own chat');
    // a command the page carries out itself does not wait for the station: it is done in the chat it was typed in
    p.station.hold('/api/slash/dispatch'); await p.send('/queue call the bank'); await p.go(mira);
    A.eq(runs(p), [['agent', 'call the bank']], 'and one the page does itself is given to the agent it was typed for, however late the station is');
  }

  { // a skill's draft that arrives after the chat changed, and a skill the station no longer has
    const station = makeStation(); station.skills.push({ slug: 'weekly-report', name: 'Weekly report', description: 'd', body: 'Write it.', available: true, enabled: true });
    const { p, nova, mira } = await pair({ station });
    await p.go(nova);
    const first = p.station.hold('/api/slash/dispatch');
    await p.send('/weekly-report sales'); await p.go(mira); p.type('for mira'); await first();
    A.eq(p.box(), 'for mira', 'the draft does not land in the chat on screen');
    await p.go(nova); A.ok(/Weekly report[\s\S]*Task: sales$/.test(p.box()), 'it is in its own chat: ' + p.box().slice(-40));
    p.type(''); p.station.skills.length = 0;
    const second = p.station.hold('/api/slash/dispatch');
    await p.send('/weekly-report sales'); await p.go(mira); await second();
    A.eq(p.box(), 'for mira', 'a refused command is not put into the chat on screen');
    await p.go(nova); A.eq(p.box(), '/weekly-report sales', 'it is back in its own chat');
  }

  { // a command the station does not know
    const { p, nova } = await pair();
    await p.go(nova); await p.send('/wekly-report sales for the third quarter');
    A.eq(p.box(), '/wekly-report sales for the third quarter', 'a mistyped command keeps its words in the box');
  }

  { // a steering note the run no longer takes
    const { p, nova, mira } = await pair();
    await p.go(nova); await p.send('plan the launch');
    p.station.refuse.set('/api/run/steer', { status: 404, body: { ok: false } });
    const steer = p.station.hold('/api/run/steer');
    await p.send('/steer keep the budget secret'); await p.go(mira); await steer();
    A.eq(p.pills(), [], 'it does not wait in the chat on screen');
    await p.station.runs[0].end('done');
    A.eq(runs(p).filter(r => r[0] === 'mira'), [], 'and never reaches its agent');
    await p.go(nova);
    A.eq(runs(p).pop(), ['agent', 'Steering note for the current task: keep the budget secret'], 'it goes in its own chat when you are back');
  }

  { // a goal's step whose agent moved to Antigravity after the step was let through: nothing is sent, the goal pauses and says why
    const { p, nova } = await pair(); await p.go(nova);
    p.ctx.CloudSave = { push() {}, confirmGoalStep: async () => true };
    const chat = p.Harness.chat, posted = () => p.station.runs.filter(r => r.body.goalContinuation === true).length;
    p.Harness.chat = o => { if (o.goalContinuation) { p.Harness.setProv('antigravity'); p.Harness.setModel('m'); } return chat(o); };
    await p.send('/goal Prepare report'); await p.settle();
    A.eq([posted(), nova.goalLoop.status], [0, 'paused'], 'the step is not sent and the goal pauses');
    A.ok(p.lines().some(t => /can't check its steps/.test(t)), 'and it says why: ' + p.lines().slice(-3).join(' | '));
  }

  { // …and one it refuses after you pressed Stop is back in the box: nothing goes behind the stop
    for (const [how, say, box] of [['/steer', '/steer include names', '/steer include names'], ['a message', 'include names', 'include names']]) {
      for (const late of ['before', 'after']) {   // the refusal comes before or after the station confirms the stop
        const { p, nova, mira } = await pair(), at = how + ', refused ' + late + ' the stop is confirmed: ';
        await p.go(nova); await p.send('plan the launch');
        p.station.refuse.set('/api/run/steer', { status: 409, body: { ok: false } });
        const steer = p.station.hold('/api/run/steer'), cancel = p.station.hold('/api/cancel');
        await p.send(say); A.ok(p.station.asked.some(a => a.route === '/api/run/steer'), at + 'it was handed to the run');
        await p.send('/stop');
        for (const step of late === 'before' ? [steer, cancel] : [cancel, steer]) { await step(); await p.settle(); }
        await p.station.runs[0].end('', 'stopped'); await p.sleep(700); await p.settle();
        A.eq([p.box(), p.pills(), runs(p).length], [box, [], 1], at + 'it is in the box, once, and nothing waits');
        await p.go(mira); await p.go(nova); await p.sleep(700); await p.settle();
        A.eq([p.box(), runs(p).length], [box, 1], at + 'coming back to the chat starts nothing');
      }
    }
  }

  { // …and a message the run took but never read, when it ends before the station confirms your Stop (0.17 review)
    for (const typed of [false, true]) {   // typed: you wrote on after Stop, so the next run is your own
      const { p, nova, mira } = await pair(), at = 'taken, then the run ends before the stop is confirmed' + (typed ? ', and you wrote on: ' : ': ');
      await p.go(nova); await p.send('plan the launch');
      p.station.refuse.set('/api/run/steer', { status: 200, body: { ok: true, next: true } });
      await p.send('include names');
      p.station.refuse.set('/api/cancel', { status: 200, body: { ok: true, cancelled: true } });
      const cancel = p.station.hold('/api/cancel');
      await p.send('/stop'); await p.station.runs[0].end('', 'stopped'); await p.sleep(700); await p.settle();
      A.eq([p.box(), p.pills(), runs(p).length], ['include names', [], 1], at + 'it is in the box and starts nothing');
      if (typed) { p.type(''); await p.send('start over'); A.eq(runs(p).length, 2, at + 'your new message runs'); }
      await cancel(); await p.settle();
      if (typed) { await p.station.runs[1].end('done'); await p.settle(); A.ok(p.lines().some(t => /done/.test(t)) && !p.lines().some(t => /RUN STOPPED/.test(t) && /start over/.test(t)), at + 'the late confirmation does not stop it: ' + p.lines().slice(-2).join(' | ')); }
      await p.go(mira); await p.go(nova); await p.sleep(700); await p.settle();
      A.eq([p.box(), p.station.runs.filter(r => r.chat).length], typed ? ['', 2] : ['include names', 1], at + 'coming back starts nothing');
    }
  }

  { // a Stop the station did not carry out takes nothing back: the unread message goes next, as after any run
    const { p, nova } = await pair(); await p.go(nova); await p.send('plan the launch');
    p.station.refuse.set('/api/run/steer', { status: 200, body: { ok: true, next: true } }); await p.send('include names');
    p.station.refuse.set('/api/cancel', { status: 500, body: { ok: false, error: 'no' } }); await p.send('/stop'); await p.settle();
    await p.station.runs[0].end('done'); await p.sleep(700); await p.settle();
    A.eq([p.box(), runs(p).filter(r => r[1] === 'include names').length], ['', 1], 'the message goes as the next turn, once');
  }

  A.report('composer-refused');
})();
