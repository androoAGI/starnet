/* node test/onboarding-keeps-answers.test.js: A PERSON'S OWN WORDS SURVIVE FIRST SETUP (0.17 review, 2026-12-21).

   The rule: what a person says is kept as they said it, whatever happens to the talk. It reaches the dossier when setup
   ends with any mission: the suggested one, an edited one, or the one they already had. Only the agent's guesses need a
   yes first.

   Each part below was seen in the running app first:
     B3  editing the suggested mission threw away every answer of the conversation.
     B4  a model that failed cost the answer: half a minute of "thinking", then setup began again without it.
     B5  a goal typed in quick setup was swapped for "just exploring" when it sounded vague, and the talk dropped vague answers.
     B6  holding or tapping Enter to get through setup accepted a goal that came filled in and was never read.
     C2  the talk offered again later said "you can review your answers in your dossier" when none of them was there.
     And closing the app in the middle started setup over, with nothing of what they had said; an Antigravity lead filed every
     further answer ("about forty") as a goal of its own.

   The REAL dialogue.js, onboarding.js, wakemind.js, dossier stores and failure wording run on the small COMMS column, and every
   write goes through app.js's own applyAgentConfig. The person is driven through the controls on screen (type, press a key by its
   label), never through an internal. */
'use strict';
const A = require('./_assert.js');
const vm = require('node:vm');
const { station, settle, read } = require('./helpers/comms-dom.js');

const app = read('frontend/app/app.js');
const writer = ['function agentDocs(a) {', 'function applyAgentConfig(patch, agentId) {'].map(h => A.fnBody(app, h));
A.ok(writer.every(w => w.length > 200 && w.length < 9000), 'app.js’s own writer is sliced whole');
const MODULES = ['interview', 'dossier', 'dossierstore', 'wakemind', 'friendlyerror', 'runoutcome', 'agycard', 'onboarding'].map(m => 'frontend/app/' + m + '.js');

/* a model that answers each setup request the way a good one does; `script` replaces any of them */
const REPLIES = {
  dig: 'ACK: friday afternoons, got it.\nASK: who reads the update once it is done?\nHINT: A person or group is enough.',
  mirror: 'OFFER1: i could draft this week’s update from your notes\nOFFER2: i could list what each client is waiting for\nOFFER3: NONE',
  read: 'READ: i can turn your notes into the update.\nPURPOSE: Help me send every client update by Friday noon.',
  example: 'RESULT: One small example.'
};
const kindOf = d => /THE TUESDAY/.test(d) ? 'dig' : /THE OFFERS/.test(d) ? 'mirror' : /THE READ/.test(d) ? 'read' : /SHOW AN EXAMPLE/.test(d) ? 'example' : '?';

/* One sitting at setup, on a station whose save is `disk.save`. Nothing else survives closing the app. */
function sit(disk, o) {
  o = o || {};
  disk.local = disk.local || {};
  const was = disk.save ? JSON.parse(disk.save) : { agent: { id: 'agent', name: 'NOVA', role: 'orchestrator' }, dossier: undefined };
  const log = { calls: [], notices: [], armed: [], goals: [], postures: [], said: [] };
  const bus = Object.assign(A.makeBus(), { off(ev, fn) { this._h[ev] = (this._h[ev] || []).filter(f => f !== fn); } });
  const s = station({
    globals: Object.assign({
      performance: { now: () => Date.now() }, U: { bus }, World: {},
      localStorage: { getItem: k => (k in disk.local ? disk.local[k] : null), setItem: (k, v) => { disk.local[k] = String(v); }, removeItem: k => { delete disk.local[k]; } },
      Chat: { beginInterview() {}, endInterview() {}, setSystem() {}, isBusy: () => false, nudge: (text, options, pick) => { log.offer = pick; } },
      Harness: {
        api: {}, configured: () => o.configured !== false, getProv: () => o.prov || 'openrouter', pingEngine: async () => true,
        chat: req => {
          const directive = String(req.messages[0].content), kind = kindOf(directive), n = log.calls.length + 1;
          log.calls.push({ kind, directive, req });
          const scripted = o.model && o.model(kind, n, req, bus);
          return scripted === undefined ? Promise.resolve({ outcome: 'succeeded', text: REPLIES[kind] || '' }) : Promise.resolve(scripted);
        }
      },
      AutonomyStore: { applyPreset: async v => { log.postures.push(v); return { ok: true }; } },
      PitchStore: { armFirstMove: t => log.armed.push(t) },
      QuestRefreshStore: { setGoal: async t => { log.goals.push(t); return { ok: true }; } },
      was, disk, log
    }, o.globals || {}),
    sources: MODULES
  });
  s.doc.querySelector = () => null;
  vm.runInContext([
    'var agent = was.agent, agents = new Map([[agent.id, agent]]);',
    'function persist() { disk.save = JSON.stringify({ agent, dossier: DossierStore.serialize() }); }',
    'function baseIdentity(name) { return "You are " + name + "."; }',
    'function composeSystemPrompt(a) { return a.docs.identity + "\\n" + a.docs.context; }',
    'function recomposeAllPrompts() {} function recomposeOrchestrators() {} function pushRoster() {} function syncChannels() {} function el() { return null; }'
  ].concat(writer, [
    'DossierStore.init({ dossier: was.dossier, docs: agentDocs(agent), canonical: true, persist });',
    'var lead = agent, commit = patch => applyAgentConfig(patch, "agent"), notify = text => log.notices.push(text);',
    'function firstSetup() { Onboarding.start({ name: "NOVA", role: "orchestrator", wake: false, agy: Harness.getProv() === "antigravity", docs: agentDocs(lead), save: persist, commit, notify, getSystem: () => lead.systemPrompt || "", done: () => { lead.onboarded = true; persist(); }, taught: () => { log.taught = (log.taught || 0) + 1; } }); }',
    'function laterTalk() { return Onboarding.offerDeferred({ name: "NOVA", docs: agentDocs(lead), save: persist, commit, notify, getSystem: () => lead.systemPrompt || "" }); }'
  ]).join('\n'), s.ctx, { filename: 'app-seams' });

  const text = cls => s.find(cls).map(e => e.textContent).join('');
  const buttons = () => s.all().filter(e => e.tagName === 'BUTTON' && s.panel() && s.panel().contains(e));
  const box = () => s.find('fnv-custom-in')[0] || null;
  const me = {
    s, log, bus, disk, text, box, settle,
    begin: async () => { vm.runInContext('firstSetup()', s.ctx); await settle(); return me; },
    later: async () => { const shown = vm.runInContext('laterTalk()', s.ctx); if (shown) { log.offer({ value: 'go' }); await settle(); } return shown; },
    question: () => text('fnv-line'),
    lead: () => text('fnv-lead'),
    keys: () => buttons().filter(b => !b.classList.contains('fnv-more')).map(b => b.textContent.replace(/^\d+\./, '')),
    screen: () => (s.panel() ? s.panel().textContent : ''),
    // read what is only said, up to the next question
    readOn: async () => { for (let n = 0; n < 12 && s.panel() && s.panel().classList.contains('fnv-wait'); n++) { log.said.push(text('fnv-line')); s.panel().dispatch('click'); await settle(); } },
    press: async label => {
      const b = buttons().find(x => x.textContent.replace(/^\d+\./, '').startsWith(label));
      if (!b) { A.ok(false, 'no key “' + label + '” on: ' + me.screen()); return; }
      b.click(); await settle(); await me.readOn();
    },
    write: async words => { const b = box(); if (!b) { A.ok(false, 'no answer box on: ' + me.screen()); return; } b.value = words; b.dispatch('input'); await settle(); },
    send: async () => { const b = s.find('fnv-custom-send')[0]; if (!b) { A.ok(false, 'no send key on: ' + me.screen()); return; } b.click(); await settle(); await me.readOn(); },
    say: async words => { await me.write(words); await me.send(); },
    docs: () => vm.runInContext('agentDocs(lead)', s.ctx),
    goals: () => JSON.parse(JSON.stringify(vm.runInContext('DossierStore.beliefs("goals")', s.ctx))).map(b => b.text),
    // the app is closed here, with no goodbye: only what the station had saved by now is there next time
    close: () => ({ save: disk.save, local: Object.assign({}, disk.local) })
  };
  return me;
}
// the long waits (30 s and 40 s) fire when the test says so; every other timer is real
function quickCeiling() {
  const held = [];
  return { setTimeout: (fn, ms) => { if (ms >= 30000) { held.push(fn); return held.length; } return setTimeout(fn, ms); }, ceiling: () => held.splice(0).forEach(fn => fn()) };
}
const Q1 = 'what made you want to set up an agent?', Q2 = 'who reads the update once it is done?';
const A1 = 'I write client updates by hand every Friday.', A2 = 'Three clients, mostly their project leads.';

(async () => {
  /* ---------- B3. an edited mission is a mission the person kept ---------- */
  {
    const t = await sit({}).begin();
    await t.press('A short conversation');
    A.eq(t.question(), Q1, 'B3: the talk opens on its first question');
    await t.say(A1);
    A.eq(t.question(), Q2, 'B3: the model’s own follow-up is asked');
    await t.say(A2);
    await t.press('Let me edit it');
    A.eq(t.box().value, 'Help me send every client update by Friday noon.', 'B3: the edit starts from the suggested mission');
    await t.say('Send every client update by Friday noon, in my words.');
    A.eq(t.docs().purpose, 'Send every client update by Friday noon, in my words.', 'B3: the edited mission is the one saved');
    A.eq(t.docs().context, A1 + '\n\n' + A2, 'B3: and both answers are in the dossier, word for word');
    await t.press('Wait for me'); await t.press('Not now');
    A.ok(vm.runInContext('lead.onboarded', t.s.ctx), 'B3: setup finished');
    A.eq(t.docs().context, A1 + '\n\n' + A2, 'B3: the answers are still there at the end');
  }
  // the long talk: what they asked for themselves goes with the edited mission too; the agent's own draft does not
  for (const [pick, task, belief] of [
    ['none of these', 'Write to the mill about a fixed delivery day', 'Write to the mill about a fixed delivery day'],
    ['i could draft this week', 'Go ahead with your offer: “i could draft this week’s update from your notes.”', 'Chose this first draft for review: “i could draft this week’s update from your notes”']
  ]) {
    const t = await sit({}, { model: kind => kind === 'dig' ? { outcome: 'succeeded', text: 'ACK: got it.\nASK: NONE' } : undefined }).begin();
    await t.press('Let’s talk it through');
    await t.say(A1);
    await t.press(pick);
    if (t.box()) await t.say(task);
    await t.press('Let me edit it');
    await t.say('Keep my clients informed every week.');
    A.eq(t.docs().context, A1, 'B3: the long talk keeps the answers of an edited mission too');
    A.ok(t.goals().includes(belief), 'B3: “' + belief + '” is in the dossier: ' + JSON.stringify(t.goals()));
    await t.press('Wait for me'); await t.press('Not now');
    A.eq(t.log.armed, [task], 'B3: and it is still the first task they get to review');
  }
  {
    const t = await sit({}, { model: kind => kind === 'read' ? { outcome: 'succeeded', text: REPLIES.read + '\nFIRST_TASK: Read my inbox.\nBELIEF style: Hates Fridays.\nSTACK: Secret spreadsheets.' } : undefined }).begin();
    await t.press('A short conversation'); await t.say(A1); await t.say(A2);
    await t.press('Let me edit it'); await t.say('Keep my clients informed every week.');
    A.eq(t.goals(), ['Keep my clients informed every week.'], 'B3: a guess nobody approved is still not filed');
    A.ok(!/Hates Fridays|Secret spreadsheets|Read my inbox/.test(t.disk.save), 'B3: nor kept anywhere in the station save');
    await t.press('Wait for me'); await t.press('Not now');
    A.eq(t.log.armed, [], 'B3: and the task the agent drafted is not lined up');
  }
  /* ---------- B4. the model fails: the same question comes back, with the answer and the reason ---------- */
  const DOWN = { text: '', error: 'openrouter http 500 — internal server error', errorCode: 'server_error', errorProvider: 'openrouter', outcome: 'failed' };
  const HERE = 'The AI provider\'s servers are having trouble right now (overloaded or erroring). Your answer is still here.';
  {
    let up = false;
    const t = await sit({}, { model: (kind, n) => kind === 'dig' && n > 1 && !up ? DOWN : undefined }).begin();
    await t.press('Let’s talk it through');
    await t.say(A1);
    A.eq(t.question(), Q2, 'B4: the first answer went through');
    await t.say(A2);
    A.eq(t.question(), Q2, 'B4: the model fails on the second question and the second question is still the one on screen');
    A.eq(t.box() && t.box().value, A2, 'B4: with their answer in the box');
    A.eq(t.text('fnv-previous'), A1, 'B4: and the first answer above it');
    A.eq(t.lead(), HERE, 'B4: the reason is on screen, in the app’s own words');
    A.eq(t.keys(), ['Send again →', 'Keep my answer and go on'], 'B4: with the two ways on');
    A.eq(t.log.calls.length, 2, 'B4: nothing more is asked of the model until they say so');
    up = true;
    await t.press('Send again');
    A.eq(t.log.calls[2] && t.log.calls[2].kind, 'dig', 'B4: the same step is asked again');
    A.ok(t.log.calls[2] && t.log.calls[2].directive.includes(A1) && t.log.calls[2].directive.includes(A2), 'B4: with both answers in it');
    await t.press('none of these'); await t.say('Write to the mill');
    await t.press('Keep this mission');
    A.eq(t.docs().context, A1 + '\n\n' + A2, 'B4: both answers reach the dossier');
    await t.press('Wait for me'); await t.press('Not now');
    A.ok(!/model connection failed/.test(t.screen()) && !t.disk.local['starnet.interview.deferred.v1'], 'B4: a model that came back leaves no failure behind');
  }
  {
    // it never comes back: the answer they corrected on the way is the one that is kept
    const t = await sit({}, { model: (kind, n) => n > 1 ? DOWN : undefined }).begin();
    await t.press('A short conversation');
    await t.say(A1); await t.say(A2);
    A.eq([t.question(), t.lead(), t.box() && t.box().value], [Q2, HERE, A2], 'B4: a failure while the mission is written brings back the last question too');
    await t.say(A2 + ' And two suppliers.');
    A.eq([t.question(), t.log.calls.length], [Q2, 3], 'B4: a corrected answer is sent, and fails the same way');
    A.ok(t.log.calls[2].directive.includes('And two suppliers.'), 'B4: with the corrected words');
    await t.press('Keep my answer and go on');
    A.eq(t.question(), 'what would you like me to help you with?', 'B4: going on without the model asks for the mission itself');
    A.eq(t.log.calls.length, 3, 'B4: and asks the model nothing more');
    await t.say('Send every update on time.');
    A.eq([t.docs().purpose, t.docs().context], ['Send every update on time.', A1 + '\n\n' + A2 + ' And two suppliers.'], 'B4: both answers reach the dossier with that mission');
    await t.press('Wait for me'); await t.press('Not now');
    A.ok(/check SETTINGS › AI & MODELS before starting a task/.test(t.screen()), 'B4: the close still says the model has to be checked');
    A.eq(t.disk.local['starnet.interview.deferred.v1'], '1', 'B4: and the talk is offered again later');
  }
  {
    // what they asked for themselves goes with the mission they choose without the model
    const t = await sit({}, { model: kind => kind === 'dig' ? { outcome: 'succeeded', text: 'ACK: got it.\nASK: NONE' } : kind === 'read' ? DOWN : undefined }).begin();
    await t.press('Let’s talk it through'); await t.say(A1);
    await t.press('none of these'); await t.say('Write to the mill about a fixed delivery day');
    A.eq([t.question(), t.lead()], [Q1, HERE], 'B4: a failure after the offers brings back the last question');
    await t.press('Keep my answer and go on'); await t.say('Send every update on time.');
    A.eq(t.goals(), ['Write to the mill about a fixed delivery day', 'Send every update on time.'], 'B4: the task they typed is in the dossier with the mission');
    await t.press('Wait for me'); await t.press('Not now');
    A.eq(t.log.armed, ['Write to the mill about a fixed delivery day'], 'B4: and is still their first task');
  }
  {
    // the station announces its retries: the reason is on screen at once, and a retry that is far off hands the question back
    let live = null;
    const t = await sit({}, { model: (kind, n, req) => n === 1 ? new Promise(() => { live = req; if (req.onRunId) req.onRunId('run-1'); }) : undefined }).begin();
    await t.press('A short conversation'); await t.say(A1);
    A.eq(t.text('fnv-thinking'), 'thinking it through', 'B4: waiting reads as waiting');
    const retry = more => t.bus.emit('provider.retry', Object.assign({ agentId: 'agent', runId: 'run-1', reason: 'server_error', attempt: 3, maxAttempts: 6 }, more));
    retry({ runId: 'someone-else', delayMs: 4700 });
    A.eq(t.text('fnv-thinking'), 'thinking it through', 'B4: another run’s trouble is not this one’s');
    retry({ delayMs: 4700 });
    A.eq(t.text('fnv-thinking'), 'The AI provider\'s servers are having trouble right now (overloaded or erroring). Trying again in 5 seconds.', 'B4: the reason is on screen the moment the station names it');
    t.bus.emit('agent.waiting', { agentId: 'agent', runId: 'run-1', phase: 'first_byte', sinceMs: 0 });
    A.eq(t.text('fnv-thinking'), 'thinking it through', 'B4: and goes once the retry is on its way');
    retry({ attempt: 4, delayMs: 11400 }); await t.settle();
    A.eq([t.question(), t.lead(), t.box() && t.box().value], [Q1, HERE, A1], 'B4: a retry that is far off hands the question back now');
    A.ok(live && live.signal && live.signal.aborted, 'B4: and the request behind it is stopped');
    await t.press('Send again');
    A.eq([t.question(), t.log.calls.length], [Q2, 2], 'B4: sending it again goes on from there');
  }
  for (const [reply, why] of [
    [{ text: '', error: 'openrouter http 401 — invalid api key', errorCode: 'auth', errorProvider: 'openrouter', outcome: 'failed' }, 'OpenRouter rejected your API key'],
    [{ text: '', error: 'openrouter http 402 — insufficient credits', errorCode: 'billing', errorProvider: 'openrouter', outcome: 'failed' }, 'Your OpenRouter account is out of credit'],
    [{ text: '', outcome: 'empty' }, 'The model sent back an empty reply'],
    [{ text: 'ACK: fri', outcome: 'cut_short' }, 'The reply was cut short'],
    [Object.assign(new Error('cannot reach the STARNET sidecar'), { starnetTransport: 'fetch' }), 'The connection dropped before the reply finished']
  ]) {
    const t = await sit({}, { model: () => (reply instanceof Error ? Promise.reject(reply) : reply) }).begin();
    await t.press('A short conversation'); await t.say(A1);
    A.eq([t.question(), t.lead(), t.box() && t.box().value, t.log.calls.length], [Q1, why + '. Your answer is still here.', A1, 1], 'B4: “' + why + '” is said at once, and the answer stays');
  }
  {
    // a model that is only slow: its request is kept, so waiting on costs nothing twice
    const t = sit({}, { model: (kind, n) => n === 1 ? new Promise(r => { slowReply = () => r({ outcome: 'succeeded', text: REPLIES.dig }); }) : undefined, globals: quickCeiling() });
    let slowReply = null;
    await t.begin();
    await t.press('A short conversation'); await t.say(A1);
    t.s.ctx.ceiling(); await t.settle();
    A.eq([t.question(), t.lead(), t.box() && t.box().value], [Q1, 'No reply from the model yet. Your answer is still here.', A1], 'B4: a slow model hands the question back, and says only what is known');
    A.eq(t.keys(), ['Keep waiting →', 'Keep my answer and go on'], 'B4: with waiting as the first way on');
    await t.press('Keep waiting');
    slowReply(); await t.settle();
    A.eq([t.question(), t.log.calls.length], [Q2, 1], 'B4: the late reply is used, and was asked for once');
  }

  /* ---------- B5. typed words stay as typed; only the explore choice means exploring ---------- */
  const EXPLORING = require('../frontend/app/dossier.js').EXPLORING, VAGUE = 'I want to be more productive';
  for (const words of [VAGUE, 'less chaos', 'Just trying it out', 'just exploring', 'getting organized', 'help me decide']) {
    const t = await sit({}).begin();
    await t.press('Quick setup');
    await t.say(words);
    A.eq([t.docs().purpose, t.goals()], [words, [words]], 'B5: “' + words + '” typed in quick setup is what the dossier holds');
    A.eq(t.question(), 'while you’re away, how much should i run on my own?', 'B5: and setup goes on');
  }
  for (const words of ['idk', 'I’m not sure yet', 'no idea where to start', 'surprise me', 'skip']) {
    const t = await sit({}).begin();
    await t.press('Quick setup');
    await t.say(words);
    A.eq([t.docs().purpose, t.goals(), t.question()], ['', [], Q1], 'B5: “' + words + '” is no direction, so it is asked again and nothing is chosen for them');
    A.eq(t.log.said.slice(-1), ['i need a direction here — even a rough one. “Just exploring” is fine too.'], 'B5: and the choice that means exploring is named');
    await t.press('Just exploring');
    A.eq([t.docs().purpose, t.goals()], [EXPLORING, []], 'B5: pressing it is what means exploring');
  }
  {
    // the talk: a vague opening gets an example, and is kept beside the request it leads to
    const t = await sit({}).begin();
    await t.press('A short conversation');
    await t.say(VAGUE);
    A.eq([t.log.calls.map(c => c.kind), t.question()], [['example'], 'is there a jumble of things i could sort for you?'], 'B5: a vague answer gets an example');
    await t.say('less stress');
    await t.press('✎I have my own idea'); await t.say('Help me plan the week before a launch.');
    await t.press('Keep this mission');
    A.eq(t.docs().context, [VAGUE, 'less stress', 'Help me plan the week before a launch.'].join('\n\n'), 'B5: every answer is kept, in order');
  }
  {
    // the model calls a clear answer exploring: that is the model's guess, not their choice
    const t = await sit({}, { model: (kind, n) => kind === 'dig' && n === 1 ? { outcome: 'succeeded', text: 'EXPLORE: YES' } : undefined }).begin();
    await t.press('A short conversation');
    await t.say('I want my evenings back.');
    A.eq(t.log.calls.map(c => c.kind), ['dig', 'example'], 'B5: so an example is shown');
    await t.say('Help me plan the week before a launch.');
    await t.press('Keep this mission');
    A.eq(t.docs().context, 'I want my evenings back.\n\nHelp me plan the week before a launch.', 'B5: what they said first is kept all the same');
  }
  for (const [second, kept] of [['yes', true], ['less stress', true], ['just curious', true], ['not sure', false], ['skip', false]]) {
    // a short answer to a follow-up is an answer: the model reads it, and it is kept
    const t = await sit({}).begin();
    await t.press('Let’s talk it through');
    await t.say(A1); await t.say(second);
    A.eq(t.log.calls.map(c => c.kind), ['dig', 'mirror'], 'B5: “' + second + '” ends the follow-ups');
    A.eq(t.log.calls[1].directive.includes('Answer: ' + second), kept, 'B5: “' + second + '” ' + (kept ? 'reaches' : 'is no answer for') + ' the model');
    await t.press('Skip for now'); await t.press('Keep this mission');
    A.eq(t.docs().context, kept ? A1 + '\n\n' + second : A1, 'B5: “' + second + '” ' + (kept ? 'is in the dossier' : 'files nothing'));
  }
  {
    // the model stops a talk that already has an answer: the last one is kept too
    const t = await sit({}, { model: (kind, n) => kind === 'dig' && n === 2 ? { outcome: 'succeeded', text: 'EXPLORE: YES' } : undefined }).begin();
    await t.press('Let’s talk it through');
    await t.say(A1); await t.say(A2);
    await t.press('Skip for now'); await t.press('Keep this mission');
    A.eq(t.docs().context, A1 + '\n\n' + A2, 'B5: the answer the model could not place is kept');
  }
  for (const [words, accepted] of [['more time', true], ['just exploring', true], ['yes', false], ['not sure yet', false]]) {
    const t = await sit({}).begin();
    await t.press('A short conversation');
    await t.say(A1); await t.say(A2); await t.press('Let me edit it');
    await t.say(words);
    A.eq(t.docs().purpose, accepted ? words : '', 'B5: “' + words + '” in the mission box ' + (accepted ? 'is the mission, as typed' : 'is no mission'));
    if (!accepted) A.ok(/^give me a direction in your words/.test(t.question()), 'B5: and is asked again');
  }
  {
    // the task they would hand over: vague or long, it is kept as they typed it
    const LONG = 'Write to the mill about a fixed delivery day, ' + 'and ask them to confirm it by phone with the Monday driver, '.repeat(5) + 'then tell me.';
    for (const task of ['less stress', LONG]) {
      const t = await sit({}).begin();
      await t.press('Let’s talk it through');
      await t.say(A1); await t.press('Skip for now');
      await t.press('none of these'); await t.say(task);
      await t.press('Keep this mission'); await t.press('Wait for me'); await t.press('Not now');
      A.eq(t.log.armed, [task], 'B5: the task they typed is their first task, whole');
      A.ok(t.goals().concat(t.docs().context.split('\n\n')).includes(task), 'B5: and the dossier holds every word of it (' + task.length + ' letters)');
    }
  }

  /* ---------- B6. Enter held or tapped through setup stops at the goal that came filled in ---------- */
  for (const [how, every, repeat] of [['held', 33, true], ['tapped', 150, false]]) {
    const t = await sit({}).begin();
    let now = 5e6; t.s.ctx.clock = () => now; vm.runInContext('Date.now = () => clock();', t.s.ctx);
    // the browser's own route: a text box gets the key, else the page does
    const enter = async rep => {
      now += every;
      const target = t.box() || t.s.body, ev = { key: 'Enter', repeat: rep, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
      if (t.box()) t.box().dispatch('keydown', ev);
      if (!ev.defaultPrevented) t.s.windowKey(ev);
      await settle();
    };
    await t.press('A short conversation');
    await t.say(A1); await t.say(A2);
    await t.press('Keep this mission');
    t.s.find('fnv-opt').find(b => /Wait for me/.test(b.textContent)).click(); await settle();   // its acknowledgement is on screen
    for (let n = 0; n < 40; n++) await enter(repeat && n > 0);
    if (repeat) {
      A.eq(t.log.goals, [], 'B6: Enter held through setup accepts no goal');
      await t.readOn();
      for (let n = 0; n < 40; n++) await enter(true);
    }
    A.eq([t.question(), t.box() && t.box().value], ['should i plan quests for this goal? you can narrow it to one milestone.', 'Help me send every client update by Friday noon.'], 'B6: Enter ' + how + ' through setup stops at the filled-in goal');
    A.eq([t.log.goals, t.log.taught], [[], undefined], 'B6: which is not accepted');
    now += 1000; await enter(false); await t.readOn();
    A.eq(t.log.goals, ['Help me send every client update by Friday noon.'], 'B6: an Enter of its own, once they have stopped, accepts it');
  }

  /* ---------- C2. the talk offered again later: they have a mission, so each answer is filed as it comes ---------- */
  const IOU = 'starnet.interview.deferred.v1', MINE = 'Run the shop well.', KNOWN = 'I run a yarn shop.';
  const finished = () => ({ local: { [IOU]: '1' }, save: JSON.stringify({ agent: { id: 'agent', name: 'NOVA', role: 'orchestrator', onboarded: true, docs: { purpose: MINE, context: KNOWN } } }) });
  const REVIEW = 'you can review your answers in your dossier.';
  {
    let answer = null;
    const t = sit(finished(), { model: (kind, n) => n === 1 ? new Promise(r => { answer = () => r({ outcome: 'succeeded', text: REPLIES.dig }); }) : undefined });
    A.ok(await t.later(), 'C2: the talk is offered again');
    await t.press('A short conversation');
    A.ok(/they’re saved in your dossier/.test(t.lead()) && !/if you keep a mission/.test(t.lead()), 'C2: it says what it does here: ' + t.lead());
    await t.say(A1);
    A.eq(t.docs().context, KNOWN + '\n\n' + A1, 'C2: an answer is in the dossier the moment it is given, after what was there');
    A.ok(t.disk.save.includes(A1), 'C2: and in the station’s save');
    answer(); await t.settle();
    await t.say(A2);
    await t.press('Keep my current setup');
    A.eq([t.docs().purpose, t.docs().context], [MINE, KNOWN + '\n\n' + A1 + '\n\n' + A2], 'C2: keeping the current setup keeps the mission, and both answers');
    A.eq(t.log.notices, [REVIEW], 'C2: so saying they are there is true');
    A.eq(t.s.D.isOpen(), false, 'C2: and the talk is over');
  }
  for (const [what, leave] of [['Esc', t => t.s.key('Escape')], ['opening another chat', t => t.s.D.preempt('session')]]) {
    const t = sit(finished());
    await t.later(); await t.press('A short conversation'); await t.say(A1);
    leave(t); await t.settle();
    A.eq([t.s.D.isOpen(), t.docs().context], [false, KNOWN + '\n\n' + A1], 'C2: leaving by ' + what + ' keeps the answer already given');
  }
  {
    const t = sit(finished());
    await t.later(); await t.press('A short conversation'); await t.press('Skip for now');
    A.eq([t.log.notices, t.docs().context], [[], KNOWN], 'C2: nothing was said, so nothing is claimed');
  }
  {
    const t = sit(finished());
    vm.runInContext('commit = () => {};', t.s.ctx);   // a write that does not land
    await t.later(); await t.press('A short conversation'); await t.say(A1); await t.say(A2); await t.press('Keep my current setup');
    A.eq(t.log.notices, ['your answers could not be saved to your dossier.'], 'C2: answers that are not there are never said to be');
  }
  {
    // the model fails: their mission is not up for replacement, and a corrected answer replaces the one it corrects
    const t = sit(finished(), { model: () => DOWN });
    await t.later(); await t.press('A short conversation'); await t.say(A1);
    await t.say(A1 + ' It takes an hour.');
    A.eq(t.docs().context, KNOWN + '\n\n' + A1 + ' It takes an hour.', 'C2: a corrected answer is in the dossier once, as corrected');
    await t.press('Keep my answer and go on');
    A.ok(t.keys().includes('Keep my current setup'), 'C2: without the model they can keep the mission they have');
    await t.press('Keep my current setup');
    A.eq([t.docs().purpose, t.goals(), t.log.notices], [MINE, [MINE], [REVIEW]], 'C2: and it stays as it was');
    A.eq([t.s.D.isOpen(), t.disk.local[IOU]], [false, '1'], 'C2: the talk ends, and is offered again because the model failed');
  }
  {
    const t = sit(finished());
    await t.later(); await t.press('Let’s talk it through'); await t.say(A1); await t.press('Skip for now');
    await t.press('none of these'); await t.say('Write to the mill');
    await t.press('Keep my current setup');
    A.eq([t.goals(), t.docs().context], [[MINE, 'Write to the mill'], KNOWN + '\n\n' + A1], 'C2: a task they typed is among their goals, once');
  }

  // "Keep my current setup" is the end of the talk whichever way it is offered: with an Antigravity lead, or with the connection gone
  for (const [what, o, drop] of [['an Antigravity lead', { prov: 'antigravity' }], ['no connection', {}, true]]) {
    const t = sit(finished(), o);
    await t.later(); if (drop) o.configured = false;
    await t.press('A short conversation'); await t.readOn(); await t.press('Keep my current setup');
    A.eq([t.s.D.isOpen(), t.question(), t.log.postures, t.log.notices], [false, '', [], []], 'C2: with ' + what + ', keeping the current setup ends the talk');
    A.eq([t.docs().purpose, t.docs().context, t.goals()], [MINE, KNOWN, [MINE]], 'C2: with ' + what + ', it stays as it was');
  }

  // (12-23) the later talk with an Antigravity lead is offered to add to what they told us: its first answer took the mission's place
  for (const [mission, after] of [[MINE, MINE], [null, 'Chase the three late invoices']]) {
    const t = sit(finished(), { prov: 'antigravity', model: () => ({ outcome: 'succeeded', text: 'Which ones first?' }) });
    if (!mission) t.docs().purpose = 'Help me try small tasks and discover what is useful as we go.';
    await t.later(); await t.press('A short conversation'); await t.readOn(); await t.say('Chase the three late invoices');
    A.eq(t.docs().purpose, after, mission ? 'a mission they have stays the mission' : 'with none, the answer becomes it');
    A.eq(t.docs().context, mission ? KNOWN + '\n\nChase the three late invoices' : KNOWN, 'and an answer that is no mission is in the dossier');
  }

  /* ---------- the app is closed in the middle: reopening brings the answers back ---------- */
  const BACK = 'welcome back. your answer is still here.', MISSION = 'Help me send every client update by Friday noon.';
  const AWAY = 'while you’re away, how much should i run on my own?', GOAL = 'should i plan quests for this goal? you can narrow it to one milestone.';
  const reopen = (t, o) => sit(t.close(), o).begin();
  {
    // closed while the model was still thinking about the first answer
    const was = await sit({}, { model: () => new Promise(() => {}) }).begin();
    await was.press('A short conversation'); await was.say(A1);
    const t = await reopen(was);
    A.eq([t.question(), t.box() && t.box().value, t.lead()], [Q1, A1, BACK], 'reopened: the question they answered is back, with the answer');
    A.eq(t.keys(), ['Send →', 'Keep my answer and go on'], 'reopened: with the two ways on');
    A.eq(t.log.calls.length, 0, 'reopened: opening the app asks the model nothing');
    await t.press('Send');
    A.eq(t.question(), Q2, 'reopened: the talk goes on from there');
    // closed again, on the follow-up this time
    const u = await reopen(t);
    A.eq([u.question(), u.text('fnv-previous'), u.box() && u.box().value, u.lead()], [Q2, A1, '', 'welcome back. friday afternoons, got it.'], 'reopened: an open question is asked again, under the answer before it');
    A.eq(u.log.calls.length, 0, 'reopened: without asking the model for it twice');
    await u.say(A2);
    A.ok(u.log.calls.length === 1 && u.log.calls[0].kind === 'read' && u.log.calls[0].directive.includes(A1) && u.log.calls[0].directive.includes(A2), 'reopened: the model hears both answers');
    // closed on the mission it suggested
    const v = await reopen(u);
    A.eq([v.question(), v.text('fnv-previous'), v.box() && v.box().value], [Q2, A1, A2], 'reopened: a suggestion they had not kept is not kept for them');
    await v.press('Send'); await v.press('Let me edit it'); await v.say('Send every update on time.');
    A.eq([v.docs().purpose, v.docs().context], ['Send every update on time.', A1 + '\n\n' + A2], 'reopened three times: both answers reach the dossier, word for word');
    // closed after the mission: only what is still open is asked
    const w = await reopen(v);
    A.eq([w.question(), w.lead()], [AWAY, 'welcome back. your mission is saved.'], 'reopened: setup goes on after the mission');
    await w.press('Wait for me');
    const x = await reopen(w);
    A.eq([x.question(), x.box() && x.box().value], [GOAL, 'Send every update on time.'], 'reopened: a question they answered is not asked again');
    await x.press('Not now');
    A.eq([x.log.taught, x.docs().purpose, x.docs().context], [1, 'Send every update on time.', A1 + '\n\n' + A2], 'reopened: setup ends with everything they said, once');
    A.ok(x.disk.save && !('interview' in JSON.parse(x.disk.save).agent.docs), 'reopened: and nothing of the draft is left behind');
  }
  {
    // the model had failed, and they closed the app on it; the words they were given back are the words that come back
    const was = await sit({}, { model: (kind, n) => n > 1 ? DOWN : undefined }).begin();
    await was.press('Let’s talk it through'); await was.say(A1); await was.say(A2);
    A.eq(was.lead(), HERE, 'the model failed on the second question');
    const t = await reopen(was);
    A.eq([t.question(), t.text('fnv-previous'), t.box() && t.box().value], [Q2, A1, A2], 'reopened after a failure: both answers are there');
    await t.press('Keep my answer and go on');
    A.eq(t.log.calls.map(c => c.kind), ['mirror'], 'reopened: going on asks no more follow-ups');
    await t.press('i could draft');
    // closed on the mission card with a first task chosen
    const u = await reopen(t);
    await u.press('Send');
    A.eq(u.log.calls.map(c => c.kind), ['read'], 'reopened: the first task they chose is not asked for again');
    await u.press('Keep this mission');
    A.eq(u.goals().slice(0, 2), ['Chose this first draft for review: “i could draft this week’s update from your notes”', MISSION], 'reopened: it is recorded with the mission');
    const v = await reopen(u);
    await v.press('Wait for me'); await v.press('Not now');
    A.eq(v.log.armed, ['Go ahead with your offer: “i could draft this week’s update from your notes.”'], 'reopened: and it is still their first task');
    A.eq(v.docs().context, A1 + '\n\n' + A2, 'reopened: with both answers in the dossier');
  }
  {
    // a task in their own words, closed right after typing it, reopened with no model connected
    const was = await sit({}).begin();
    await was.press('Let’s talk it through'); await was.say(A1); await was.press('Skip for now');
    await was.press('none of these'); await was.say('Write to the mill');
    const t = await reopen(was, { configured: false });
    A.eq(t.log.said, [], 'nothing is said yet');
    await t.readOn();
    A.ok(/my wire is dark/.test(t.log.said.join()), 'reopened without a model: it says so');
    await t.say('Send every update on time.');
    A.eq([t.docs().purpose, t.docs().context, t.goals()], ['Send every update on time.', A1, ['Write to the mill', 'Send every update on time.']], 'reopened without a model: the answer and the task reach the dossier with the mission');
    await t.press('Wait for me');
    A.eq(t.log.armed, ['Write to the mill'], 'reopened without a model: the task is still their first');
  }
  {
    const was = await sit({}).begin();
    await was.press('Quick setup'); await was.say(VAGUE);
    const t = await reopen(was);
    A.ok(/2 of 2 · While you are away/.test(t.screen()), 'quick setup reopened: it goes on with its second question: ' + t.screen().slice(0, 90));
    await t.press('Wait for me');
    A.eq([t.log.taught, t.docs().purpose, t.disk.local[IOU]], [1, VAGUE, '1'], 'quick setup reopened: and ends with the goal they typed');
  }
  {
    // vague words, closed on the example they led to
    const was = await sit({}).begin();
    await was.press('A short conversation'); await was.say(VAGUE);
    const t = await reopen(was);
    A.eq([t.question(), t.box() && t.box().value], [Q1, VAGUE], 'reopened: vague words come back like any answer');
    const u = await reopen(was);
    await u.press('Send');
    A.eq(u.log.calls.map(c => c.kind), ['example'], 'reopened: sending them shows an example again');
    await t.press('Keep my answer and go on');
    A.eq([t.question(), t.docs().context], ['what would you like me to help you with?', VAGUE], 'reopened: going on asks for the mission, and keeps them');
    await t.say('Plan my launches.');
    A.eq([t.docs().purpose, t.docs().context], ['Plan my launches.', VAGUE], 'reopened: beside it');
  }
  {
    // no mission in the end: nothing is filed, and nothing is thrown away. The talk offered later brings it to the dossier
    const was = await sit({}).begin();
    await was.press('A short conversation'); await was.say(A1); await was.say(A2);
    await was.press('Keep exploring without a goal'); await was.press('Wait for me');
    A.eq([was.log.taught, was.docs().purpose, was.docs().context], [1, EXPLORING, ''], 'exploring without a goal files nothing');
    const t = sit(was.close());
    A.ok(await t.later(), 'the talk is offered later');
    A.eq(t.docs().context, A1 + '\n\n' + A2, 'and taking it files what they had already said');
    A.ok(t.keys().includes('A short conversation — your work and goals'), 'before it asks anything new');
  }
  /* Wherever it is closed: a person answers what is on screen, and the app is closed at each screen in turn, then during each
     model call. The dossier, the first task and the end must be the ones of a setup nobody closed, with nothing asked twice. */
  {
    const OWN = 'Send every update on time.', JUMBLE = 'is there a jumble of things i could sort for you?';
    const until = [[AWAY, 'Wait for me'], [/^should i plan quests/, 'Not now']], edit = [[/^is this the mission/, 'Let me edit it'], ['what should my mission be?', null, OWN]];
    const PEOPLE = {
      'a short talk, the mission edited': [[/^i’m NOVA/, 'A short conversation'], [Q1, null, A1], [Q2, null, A2], ...edit, ...until],
      'a long talk, an offer taken': [[/^i’m NOVA/, 'Let’s talk it through'], [Q1, null, A1], [Q2, null, A2], [/^which would help first/, 'i could draft'], [/^is this the mission/, 'Keep this mission'], ...until],
      'a long talk, a task of their own': [[/^i’m NOVA/, 'Let’s talk it through'], [Q1, null, A1], [Q2, null, A2], [/^which would help first/, 'none of these'], ['what would you actually hand me?', null, 'Write to the mill'], ...edit, ...until],
      'vague words, then a real one': [[/^i’m NOVA/, 'A short conversation'], [Q1, null, VAGUE], [JUMBLE, null, 'Sort my garden jobs'], [/^is this the mission/, 'Keep this mission'], ...until],
      'quick setup': [[/^i’m NOVA/, 'Quick setup'], [Q1, null, OWN], ...until]
    };
    const live = async (person, closeAt, hangOn) => {
      const answered = person.map(() => 0), given = [], wrong = [];
      let t = await sit({}, { model: (kind, n) => n === hangOn ? new Promise(() => {}) : undefined }).begin(), n = 0;
      for (; n < 40 && !t.log.taught; n++) {
        if (n === closeAt || !t.keys().length) { t = await reopen(t); if (t.log.taught) break; }
        const q = t.question(), at = person.findIndex(([ask]) => ask.test ? ask.test(q) : ask === q), [, key, words] = person[at] || [];
        if (t.keys().includes('Keep my answer and go on')) { if (!given.includes(t.box().value)) wrong.push('“' + t.box().value + '” was never said'); await t.send(); continue; }
        if (at < 0) { wrong.push('nobody expected “' + q + '”'); break; }
        answered[at]++;
        if (words) { given.push(words); await t.say(words); } else await t.press(key);
      }
      person.forEach(([ask, , words], i) => { if ((words || ask === AWAY) && answered[i] !== 1) wrong.push('“' + ask + '” was answered ' + answered[i] + ' times'); });
      return { n, calls: t.log.calls.length, wrong, end: { docs: t.docs(), goals: t.goals(), armed: t.log.armed, taught: t.log.taught } };
    };
    for (const [who, person] of Object.entries(PEOPLE)) {
      const whole = await live(person), odd = whole.wrong.slice();
      for (const [at, hangOn] of [...Array(whole.n + 1).keys()].map(n => [n]).concat([...Array(whole.calls).keys()].map(n => [undefined, n + 1]))) {
        const r = await live(person, at, hangOn), when = hangOn ? 'during model call ' + hangOn : 'at screen ' + at;
        odd.push(...r.wrong.map(w => when + ': ' + w));
        if (JSON.stringify(r.end) !== JSON.stringify(whole.end)) odd.push(when + ': ends in ' + JSON.stringify(r.end));
      }
      A.eq(odd, [], 'closed anywhere, ' + who + ': the same dossier as when nobody closed it');
      A.ok(whole.end.taught === 1 && person.every(([, , words]) => !words || JSON.stringify(whole.end).includes(words)), who + ': and every word they gave is in it');
    }
  }
  for (const junk of ['x', 7, { turns: 'x' }, { turns: [null, {}, { question: Q1 }], asked: 4, left: 'x', step: 'z', pace: 'deep' }, { step: 3 }]) {
    const t = await sit({ save: JSON.stringify({ agent: { id: 'agent', name: 'NOVA', role: 'orchestrator', docs: { interview: junk } } }) }).begin();
    A.ok(t.keys().some(k => /^Quick setup/.test(k)), 'a damaged draft starts setup as usual: ' + JSON.stringify(junk));
  }
  {
    const seam = app.slice(app.indexOf('Onboarding.start({'), app.indexOf('stations: (typeof StationTemplates'));
    A.ok(/docs: agentDocs\(met\), save: persist, wake:/.test(seam), 'the app gives setup its own save, as this test does');
  }

  /* ---------- an Antigravity lead asks its own questions: the answers say more about the mission, they are not goals ---------- */
  {
    const JOB = 'Rename the invoices in my Downloads folder.', ASKS = ['By when do you need them?', 'About how many are there?', 'Should I touch anything but PDFs?', 'I understood: about forty PDFs, by Friday.'];
    const agy = down => ({ prov: 'antigravity', model: (kind, n) => n === down ? DOWN : { outcome: 'succeeded', text: ASKS[n - 1] } });
    const talk = async o => { const t = await sit({}, o).begin(); await t.press('Let’s talk it through'); await t.say(JOB); await t.say('By next Friday'); return t; };
    const t = await talk(agy());
    A.eq([t.question(), t.docs().purpose, t.docs().context], [ASKS[1], JOB, 'By next Friday'], 'Antigravity: an answer is in the dossier the moment it is given');
    await t.say('About forty'); await t.say('No, just the PDFs');
    A.eq(t.docs().context, 'By next Friday\n\nAbout forty\n\nNo, just the PDFs', 'Antigravity: every answer is there, word for word');
    A.eq(t.goals(), [JOB], 'Antigravity: and the goal is the one they gave');
    await t.press('Wait for me');
    A.eq([t.log.taught, 'interview' in t.docs()], [1, false], 'Antigravity: setup ends with no draft left');
    // it stops answering: what it says about the answers is true
    const u = await talk(agy(3)); await u.say('About forty');
    A.ok(/Your answers are saved/.test(u.log.said.join()), 'Antigravity: a talk that fails says the answers are saved');
    A.eq([u.docs().purpose, u.docs().context], [JOB, 'By next Friday\n\nAbout forty'], 'Antigravity: and they are');
    // closed in the middle
    const v = await reopen(await talk(agy()), agy());
    A.eq([v.question(), v.docs().purpose, v.docs().context], [AWAY, JOB, 'By next Friday'], 'Antigravity, reopened: setup goes on after the mission, with the answers in the dossier');
    await v.press('Wait for me');
    A.eq([v.log.taught, v.log.calls.length, v.disk.local[IOU]], [1, 0, '1'], 'Antigravity, reopened: it ends, and the rest of the talk is offered later');
  }
  A.report('onboarding-keeps-answers');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
