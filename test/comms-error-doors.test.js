/* node test/comms-error-doors.test.js — A FAILED REPLY KEEPS THE BUTTON THAT FIXES IT.

   "This conversation got too long" told you to start a fresh chat and gave you no button for it. An out-of-credits reply had
   its OPEN AI & MODELS button only until the chat was drawn again: after a switch, a restart or the next failure it offered
   "Try again", which can only fail the same way, or nothing (release review 12-21, D10).

   Both errors are the station's own here: the real loop's end for a chat the model cannot hold, and the real refusal of an
   empty StarNet balance (sidecar/budgetcaps.js). The page is the real one (test/helpers/chat-rig.js). */
'use strict';
const A = require('./_assert.js');
const events = require('../shared/events.js');
const { makeEmitter } = require('../shared/emitter.js');
const { makeCostEngine } = require('../sidecar/cost.js');
const { runAgentLoop } = require('../sidecar/loop.js');
const { managedRefusalMessage } = require('../sidecar/budgetcaps.js');
const { open, settle } = require('./helpers/chat-rig.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const NEW = '+ New chat', MODELS = '▸ OPEN AI & MODELS', AGAIN = '↻ Try again';
const LONG = '⚠ This conversation got too long for the model', BROKE = '⚠ You\'re out of StarNet credits';
const last = p => p.station.runs.filter(r => r.chat).pop();
// the buttons on screen, each with the reply it stands under (the bug-report one is under every failure and not counted)
function buttons(p) {
  const out = [];
  for (const n of p.document.querySelectorAll('#chat-log > *')) {
    if (n.classList.contains('cmsg')) out.push([[LONG, BROKE].find(s => n.textContent.includes(s)) || n.querySelector('.body').textContent, []]);
    if (n.classList.contains('choice-row')) for (const b of n.querySelectorAll('.choice')) if (!/copy diagnostics/.test(b.textContent)) out[out.length - 1][1].push(b.textContent);
  }
  return out.filter(o => o[1].length);
}
// what a live voice call takes a sentence for: the label of the button it would press, or '' (voice-live.js, its own two functions)
const VOICE = readFrontendFile('frontend/app/voice-live.js'), cut = (from, to) => VOICE.slice(VOICE.indexOf(from), VOICE.indexOf(to));
const hears = (p, said) => new Function('document', cut('  function chipButtons() {', '  /* ⛔ THE ONLY WAIT') + cut('  function matchChoice(said, labels) {', '  function chipCommand(lower) {')
  + '\nreturn said => { const all = chipButtons(), at = matchChoice(said, all.map(chipLabel)); return at < 0 ? "" : all[at].textContent; };')(p.document)(said);
const press = async (p, label) => { const all = [...p.document.querySelectorAll('#chat-log .choice')].filter(b => b.textContent === label); all[all.length - 1].dispatchEvent(new (p.get('Event'))('pointerdown', { button: 0, bubbles: true })); await settle(); };

// the model refuses the run because the chat is too long for it: the loop's own error, as the wire carries it
async function tooLong(p, text) {
  await p.send(text); const run = last(p), bus = A.makeBus(), seen = A.collectBus(bus, events.names());
  const provider = { priceOf: () => ({ in: 1, out: 2 }), contextLimit: () => 0, async *stream() { throw Object.assign(new Error('prompt is too long: 215000 tokens > 200000 maximum'), { status: 400 }); } };
  await runAgentLoop({ messages: run.messages, provider, emit: makeEmitter(bus, () => {}), cost: makeCostEngine({ priceOf: provider.priceOf }), model: 'm', agentId: run.agent, runId: run.id, tools: [], limits: {}, capCtx: { canRun: () => true, canUse: () => ({ ok: true }), agentId: run.agent, room: 'office' } });
  for (const e of seen.filter(e => e.name === 'agent.run.error')) await run.line(e.name, e.payload);
  await run.end('', 'error'); await settle();
}
async function broke(p, text) {
  await p.send(text); const no = managedRefusalMessage({ exhausted: true });
  await last(p).line('agent.run.error', { message: no.message, transient: no.transient, failureCode: no.code });
  await last(p).end('', 'error'); await settle();
}

(async () => {
  /* ---- a chat that got too long: the button opens a new one with the same agent, in the same project ---- */
  {
    let p = await open(); const w = p.chat('Report', 'mira'); w.projectRoot = 'C:/work/site'; await p.go(w);
    await tooLong(p, 'write the report');
    A.eq(buttons(p), [[LONG, [NEW]]], 'it says the chat got too long and offers a new one, never the same try again');
    p.type('half a thought'); await press(p, NEW);
    A.eq([p.now().id !== w.id, p.now().agentId, p.now().projectRoot, p.now().history.length, p.box()], [true, 'mira', 'C:/work/site', 0, ''], 'it opens an empty chat with the same agent in the same project');
    const fresh = p.now().id;
    await p.go(w); A.eq([p.box(), buttons(p)], ['half a thought', [[LONG, [NEW]]]], 'the long one keeps your words and its button');
    await press(p, NEW); A.eq(p.now().id, fresh, 'pressing it again opens the same empty chat, not one more');
    await p.go(w);
    p = await p.reopen(); await p.go(w.id);
    A.eq(buttons(p), [[LONG, [NEW]]], 'and has it after StarNet is opened again');
    A.eq(p.errors, [], 'nothing threw');
  }

  /* ---- both errors in one chat ---- */
  {
    let p = await open(); const w = p.chat('Report', 'mira'), other = p.chat('Shopping', 'finn'); await p.go(w);
    await broke(p, 'write the report');
    A.eq(buttons(p), [[BROKE, [MODELS]]], 'out of credits offers the place to add them');
    await press(p, MODELS); await press(p, MODELS); A.eq([p.windows, buttons(p)], [['provider:starnet', 'provider:starnet'], [[BROKE, [MODELS]]]], 'it opens there, as often as it is pressed');
    await tooLong(p, 'write it anyway');
    A.eq(buttons(p), [[BROKE, [MODELS]], [LONG, [NEW]]], 'the next failure does not take the button of the one before');
    p.Chat.choices([{ label: 'Yes', value: 1 }], () => {});
    A.eq(buttons(p), [[BROKE, [MODELS]], [LONG, [NEW, 'Yes']]], 'nor does a question');
    A.eq([hears(p, 'yes'), hears(p, 'the first one'), hears(p, 'I want a new chat window in my app')], ['Yes', 'Yes', ''], 'and what you say in a voice call answers the question, never an older button');
    await p.go(other); await p.go(w); A.eq(buttons(p), [[BROKE, [MODELS]], [LONG, [NEW]]], 'both are there after a switch');
    A.eq(hears(p, 'I want a new chat window in my app'), '', 'where neither waits for an answer');
    p = await p.reopen(); await p.go(w.id); A.eq(buttons(p), [[BROKE, [MODELS]], [LONG, [NEW]]], 'and after StarNet is opened again');
    await p.send('and now?'); await last(p).end('Here it is.'); await settle();
    p = await p.reopen(); await p.go(w.id); A.eq(buttons(p), [[BROKE, [MODELS]], [LONG, [NEW]]], 'and when the agent has answered since');
    await press(p, MODELS); A.eq(p.windows, ['provider:starnet'], 'it still opens the same place');
    A.eq(p.errors, [], 'nothing threw');
  }

  /* ---- credits come back while StarNet is closed: the same message can be tried again ---- */
  {
    let p = await open(); const w = p.chat('Report', 'mira'); await p.go(w); await broke(p, 'write the report');
    p = await p.reopen(); await p.go(w.id); A.eq(buttons(p), [[BROKE, [MODELS, AGAIN]]], 'a chat that ended on it offers both');
    await press(p, AGAIN); A.eq([last(p).said, buttons(p)], ['write the report', []], 'and trying again runs your message, with the failed reply gone');
  }

  /* ---- a button that names a provider still names it, whether the run failed or never started ---- */
  {
    let p = await open(); const w = p.chat('Report', 'mira'), SIGN = '⏼ SIGN IN TO CHATGPT'; await p.go(w);
    await p.send('one'); await last(p).line('agent.run.error', { message: 'OpenRouter HTTP 401 — invalid api key', transient: false, failureCode: 'auth' }); await last(p).end('', 'error');
    p.station.refuse.set('/api/run', { status: 500, body: { error: 'sidecar failure: Not signed in to ChatGPT — connect a ChatGPT subscription first.', code: 'codex_not_connected' } });
    await p.send('two'); A.eq(buttons(p).map(b => b[1]), [[MODELS], [SIGN]], 'a refused key and a missing sign-in have each their own');
    p = await p.reopen(); await p.go(w.id); A.eq(buttons(p).map(b => b[1]), [[MODELS], [SIGN, AGAIN]], 'and keep it');
    await press(p, MODELS); await press(p, SIGN); A.eq(p.windows, ['provider:openrouter', 'provider:codex'], 'each opens on its own provider');
  }

  /* ---- replies saved before the button was kept, and failures with no button of their own ---- */
  {
    const p = await open(), w = p.chat('Old', 'mira'), ts = Date.now() - 60000, KINDS = p.get('Friendly').KINDS;
    const failed = (kind, extra) => ({ role: 'assistant', content: '⚠ ' + KINDS[kind].msg, error: true, ts, ...extra });
    w.history.push({ role: 'user', content: 'one', ts }, failed('managed_credit'), { role: 'user', content: 'two', ts }, failed('context_overflow'), { role: 'user', content: 'three', ts }, failed('timeout'));
    await p.go(w); A.eq(buttons(p), [[BROKE, [MODELS]], [LONG, [NEW]], ['⚠ ' + KINDS.timeout.msg, [AGAIN]]], 'an old reply is known by its words; one with no button of its own can be tried again');
    // the page that shows this one after a reload has already reconnected
    const x = p.chat('Restarted', 'mira'); x.history.push({ role: 'user', content: 'one', ts }, failed('stale_session', { door: { action: 'reload', kind: 'stale_session' } }));
    await p.go(x); A.eq(buttons(p), [['⚠ ' + KINDS.stale_session.msg, [AGAIN]]], 'a reload that has happened is not asked for again');
    A.eq(p.errors, [], 'nothing threw');
  }

  A.report('comms-error-doors.test');
})().catch(e => { console.log('FAIL: comms-error-doors.test threw — ' + (e && e.stack || e)); process.exit(1); });
