/* node test/onboarding-keeps-answers.test.js: A PERSON'S OWN WORDS SURVIVE FIRST SETUP (0.17 review, 2026-12-21).

   The rule: what a person says is kept as they said it, whatever happens to the talk. It reaches the dossier when setup
   ends with any mission: the suggested one, an edited one, or the one they already had. Only the agent's guesses need a
   yes first.

   Each part below was seen in the running app first:
     B3  editing the suggested mission threw away every answer of the conversation.

   The REAL dialogue.js, onboarding.js, wakemind.js, interview.js, dossier.js, dossierstore.js and friendlyerror.js run on the
   small COMMS column, and every write goes through app.js's own applyAgentConfig. The person is driven through the controls on
   screen (type, press a key by its label), never through an internal. */
'use strict';
const A = require('./_assert.js');
const vm = require('node:vm');
const { station, settle, read } = require('./helpers/comms-dom.js');

const app = read('frontend/app/app.js');
const writer = ['function agentDocs(a) {', 'function applyAgentConfig(patch, agentId) {'].map(h => A.fnBody(app, h));
A.ok(writer.every(w => w.length > 200 && w.length < 9000), 'app.js’s own writer is sliced whole');
const MODULES = ['interview', 'dossier', 'dossierstore', 'wakemind', 'friendlyerror', 'onboarding'].map(m => 'frontend/app/' + m + '.js');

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
  const log = { calls: [], notices: [], armed: [], goals: [], postures: [] };
  const bus = Object.assign(A.makeBus(), { off(ev, fn) { this._h[ev] = (this._h[ev] || []).filter(f => f !== fn); } });
  const s = station({
    globals: Object.assign({
      performance: { now: () => Date.now() }, U: { bus }, World: {},
      localStorage: { getItem: k => (k in disk.local ? disk.local[k] : null), setItem: (k, v) => { disk.local[k] = String(v); }, removeItem: k => { delete disk.local[k]; } },
      Chat: { beginInterview() {}, endInterview() {}, setSystem() {}, isBusy: () => false, nudge: (text, options, pick) => { log.offer = pick; } },
      Harness: {
        configured: () => o.configured !== false, getProv: () => 'openrouter', pingEngine: async () => true,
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
    'function firstSetup() { Onboarding.start({ name: "NOVA", role: "orchestrator", wake: false, docs: agentDocs(lead), save: persist, commit, notify, getSystem: () => lead.systemPrompt || "", done: () => { lead.onboarded = true; persist(); }, taught: () => { log.taught = (log.taught || 0) + 1; } }); }',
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
    readOn: async () => { for (let n = 0; n < 12 && s.panel() && s.panel().classList.contains('fnv-wait'); n++) { s.panel().dispatch('click'); await settle(); } },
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
    // the app is closed here: only what the station saved is there next time
    close: () => { vm.runInContext('Onboarding.stop()', s.ctx); return disk; }
  };
  return me;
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
  A.report('onboarding-keeps-answers');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
