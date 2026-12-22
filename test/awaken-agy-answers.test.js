/* node test/awaken-agy-answers.test.js — the terminal's setup talk with an Antigravity lead keeps what you say as what it is.

   The first answer is the mission. Every later one is more about it. The terminal filed those as goals of their own, so the station later
   offered to plan "About forty". Locks: the mission is the one goal · every later answer is in context.md, word for word and beside the
   question it answers · what the terminal saved says the same after it is read back. A fake station; no sidecar, no Antigravity. */
'use strict';
const A = require('./_assert.js');
const M = require('../bin/lib/app-modules.js').load();

const MISSION = 'Run my invoice reminders', LATER = ['About forty', 'Every Friday before noon', 'My bookkeeper reads them'];
const QUESTIONS = ['How many go out each month?', 'When do they go out?', 'Who reads the replies?'];

(async () => {
  const saves = []; let clock = 1800000000000, turn = 0;
  const answer = (json, status) => ({ ok: !status || status < 400, status: status || 200, json });
  const st = {
    async get(p) {
      if (p === '/api/save?agent=agent') return answer({ save: saves.length ? saves[saves.length - 1] : null });
      if (p === '/api/providers') return answer({ providers: [{ id: 'antigravity', name: 'Antigravity', configured: true }] });
      if (p === '/api/auth/antigravity/models') return answer({ models: [{ id: 'gemini-pro' }], default: 'gemini-pro' });
      if (p === '/api/permissions') return answer({ grants: [], masterBypass: false });
      if (p === '/api/autonomy/posture') return answer({ summary: M.Autonomy.fresh() });
      return answer({}, 404);
    },
    async post(p, body) {
      if (p !== '/api/save') return answer({ ok: true });
      saves.push(JSON.parse(JSON.stringify(body)));
      return answer({ ok: true, _saveRevision: saves.length, revision: saves.length });
    },
    // the lead: says hello, then asks its three follow-ups, then sums up
    async chat(c) { return { text: /Introduce yourself/.test(c.directive) ? 'Hello, I am ready.' : (QUESTIONS[turn++] || 'Understood. Start with last month.'), outcome: 'succeeded' }; },
    open() { return true; }
  };
  const typed = [MISSION, ...LATER], asked = [];
  let said = '';
  const io = {
    stage() {}, speaker() {}, note() {}, feed() {}, roster() {},
    async say(parts) { said = (parts || []).map(p => p.text || p.t || '').join(''); },
    async ask(spec) {
      const opts = spec.options || [], pick = re => { const o = opts.find(x => re.test(x.label)); return o && Object.assign({}, o); };
      if (spec.custom && opts.some(o => /^Finish here/.test(o.label)) || /^What would you like your crew/.test(said)) { asked.push(said); return { value: typed.shift(), custom: true }; }
      for (const re of [/station codename/, /^Composed/, /^Ask for approval/, /Antigravity — already connected/, /^gemini-pro/, /^Let’s talk it through/, /^Start with one room/]) { const o = pick(re); if (o) return o; }
      return Object.assign({}, opts.find(o => !o.skip) || opts[0]);
    }
  };
  const aw = require('../bin/lib/awaken.js').makeAwakening({ st, io, mods: M, now: () => (clock += 300), sleep: () => new Promise(r => setImmediate(r)) });
  const res = await aw.run({ save: null, resume: false, privateStation: true });
  A.ok(res && res.ok, 'fixture: the terminal setup finishes');
  A.eq(typed.length, 0, 'fixture: all four answers were asked for');
  A.eq(asked.slice(1), QUESTIONS, 'fixture: the later three were the lead’s own questions');

  const save = saves[saves.length - 1], docs = save.agent.docs || {};
  const goals = M.Dossier.hydrate(save.dossier).dims.goals.map(b => b.text);
  A.eq(docs.purpose, MISSION, 'the first answer is the mission');
  A.eq(goals, [MISSION], 'and it is the one goal on file');
  LATER.forEach((text, i) => A.ok(String(docs.context).includes('Question: ' + QUESTIONS[i] + '\nAnswer: ' + text), 'context.md keeps "' + text + '" beside its question'));
  A.report('awaken-agy-answers.test');
})().catch(e => { console.error(e); process.exit(1); });
