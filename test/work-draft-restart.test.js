'use strict';
/* test/work-draft-restart.test.js: a workflow you did not save is still there after StarNet is closed and opened again, and "Last run" in
   Work is the last run (12-22, findings 4 and 14 of the use-it-for-real check).

   Work said "Unsaved" beside a new workflow, and the words were gone after a restart. They are now kept on this computer for this station,
   the way the message box keeps what was typed: never a key, only so many, and gone once saved or cleared. A second window over the same
   storage is the restart. */
const assert = require('node:assert/strict');
const store = new Map();
global.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
global.Workstreams = require('../frontend/app/workstreams.js');   // the filter customers get, never a stand-in (12-23: a stand-in here hid that the real one kept this test's key)
const SM = require('../frontend/app/stripmodel');
const workWindow = require('./helpers/work-window');
const wait = ms => new Promise(r => setTimeout(r, ms));
const KEPT = 'starnet.workflow-drafts.v1';
const TASKS = [{ aid: 'orion', text: 'Read the notes.' }, { aid: 'luna', text: 'Write the summary.' }];
// made up while the test runs: one of letters only, as the check of 12-23 typed it, and one as they are handed out
const letters = Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)).join(''), LETTER_KEY = 'sk-' + letters, REAL_KEY = 'sk-proj-' + 'aB3dE5fG7hJ9kL2m'.repeat(3);
const GONE = '[key not saved, paste it again]';
const kept = () => JSON.parse(store.get(KEPT) || '{"drafts":[]}').drafts;
async function open(prepare) {
  const w = workWindow({ globals: { localStorage: global.localStorage, Workstreams: global.Workstreams } });
  w.pickedRoom = null;
  await prepare?.(w);
  w.win.openHome(); await w.settle();
  return w;
}
const save = w => { w.key = w.save('Weekly digest', TASKS); };

(async () => {
  // a new workflow
  const a = await open();
  await a.press('+ New workflow');
  await a.type('#ws-name', 'Shop digest');
  await a.type('#ws-purpose', 'Collect three facts. ' + LETTER_KEY + ' and ' + REAL_KEY + ' open the shop.');
  await wait(600);
  assert.equal(kept().length, 1, 'the words are on this computer before anything closes');
  for (const key of [LETTER_KEY, REAL_KEY]) assert.equal(store.get(KEPT).includes(key.slice(0, 16)), false, 'a key never is: ' + key.slice(0, 10));
  assert.equal(a.$('#ws-purpose').value.includes(REAL_KEY), true, 'on the screen it stays as typed');
  const b = await open();
  assert.match(b.text(), /Shop digest.*Unsaved ›/, 'it is in the list after a restart');
  await b.press(b.$('[data-resume]') ? '[data-resume]' : '[data-route]');
  assert.equal(b.$('#ws-name')?.value, 'Shop digest');
  assert.equal(b.$('#ws-purpose')?.value, 'Collect three facts. ' + GONE + ' and ' + GONE + ' open the shop.', 'only the keys are gone, and it says so');
  // cleared: gone for good
  await b.press('•••');
  await b.press('Discard draft');
  await wait(600);
  assert.equal(kept().length, 0, 'a cleared one is not kept');
  assert.doesNotMatch((await open()).text(), /Shop digest/);

  // a changed step of a saved workflow, and saving it
  store.clear();
  const c = await open(save);
  await c.press('[data-route="' + c.key + '"]');
  await c.press('[data-pos="0"]');
  await c.press('[data-strip="instructions"]');
  await c.type('#ws-purpose', 'Read only the newest notes.');
  await wait(600);
  assert.equal(kept().length, 1);
  const d = await open(save);
  assert.match(d.$('[data-route="' + d.key + '"]').textContent, /Unsaved changes ›$/);

  // what is stored can be wrong in every way: Work opens with what is whole in it
  const whole = JSON.parse(store.get(KEPT));
  for (const bad of ['{', '[]', 'null', '{"station":1}', JSON.stringify({ ...whole, drafts: 'x' }), JSON.stringify({ ...whole, drafts: [null, 7, { slot: {}, tasks: 3 }, { slot: 'x' }] })]) {
    store.set(KEPT, bad);
    const w = await open(save);
    assert.match(w.$('[data-route="' + w.key + '"]').textContent, /Weekly digest/, bad.slice(0, 30));
    assert.doesNotMatch(w.text(), /Unsaved/);
  }
  // another station's drafts are not this one's
  store.set(KEPT, JSON.stringify({ ...whole, station: 'another' }));
  assert.doesNotMatch((await open(save)).text(), /Unsaved/);

  // only so many are kept, the newest ones
  store.clear();
  const st = d.st, many = new Map();
  for (let i = 0; i < 40; i++) many.set('new:' + i, { ...whole.drafts[0], slot: 'new:' + i, id: undefined, name: 'Draft ' + i, dirty: true });
  SM.shelf(st, 'drafts').sync([...many.values()]);
  assert.deepEqual([kept().length, kept()[19].name], [20, "Draft 39"]);

  // "Last run" is the newest run that ended, a saved workflow's too
  store.clear();
  const job = (w, id, line, startedAt, more) => w.jobs.set(id, { id, line, name: id, text: 'x', inputStatus: 'full', status: 'delivered', outcome: 'delivered', startedAt, endedAt: startedAt + 1, output: 'Answer ' + id,
    streamId: 's' + id, runs: w.line(line).steps.map((s, i) => ({ agentId: s.agentId, runId: id + i, dockId: s.id, reason: 'done' })).reverse(), ...more });
  const e = await open(w => {
    save(w); w.old = w.save('One question', TASKS, 'past');
    job(w, 'job-old', w.old, 10); job(w, 'job-new', w.key, 20); job(w, 'job-now', w.old, 30, { status: 'running', outcome: null, endedAt: null });
  });
  assert.match(e.$('.ws-last')?.textContent || '', /^Last run · Weekly digest/);
  await e.press('.ws-last');
  assert.match(e.text(), /Answer job-new/, 'and it opens that run');

  // r6bad-9 (12-24): a run that failed at step 2 while Work was closed: the workflow opened on step 1, and the reason stood only on step 2
  store.clear();
  const f = await open(w => {
    save(w); w.fine = w.save('One question', TASKS); const [one, two] = w.line(w.key).steps;
    job(w, 'job-bad', w.key, 20, { status: 'problem', outcome: 'failed', output: '', error: two.agentId + ' failed: a reason nobody knows', stop: { code: 'stage_failed', dockId: two.id, why: '' },
      runs: [{ agentId: two.agentId, runId: 'r2', dockId: two.id, reason: 'error' }, { agentId: one.agentId, runId: 'r1', dockId: one.id, reason: 'done' }] });
    job(w, 'job-fine', w.fine, 10, { status: 'stopped', outcome: 'stopped', output: '' });
  });
  const at = () => f.$('.ws-tile[data-pos][aria-pressed="true"]')?.dataset.pos;
  await f.press('[data-route="' + f.key + '"]'); await f.settle();
  assert.deepEqual([at(), /failed: a reason nobody knows/.test(f.text())], ['1', true], 'it opens on the step that failed, with its reason');
  await f.press('[data-pos="0"]'); await f.settle();
  assert.equal(at(), '0', 'the other steps are a press away');
  f.win.openHome(); await f.settle(); await f.press('[data-route="' + f.fine + '"]'); await f.settle();
  assert.equal(at(), '0', 'a run the person stopped is no failure: that workflow opens on its first step');

  // the first job "Set it up for me" wrote (paid for) is as unsent as typed words: it was gone after a restart. Undo takes it away
  store.clear();
  const DRAFT = { ok: true, starter: 'research_line', name: 'AI digest', briefs: { RESEARCHER: 'Find the news.', WRITER: 'Write the digest.' }, job: 'This week in AI.', usd: .002, model: 'pretend-1' };
  const g = await open(w => { w.reply = url => url.endsWith('/api/routing/line-draft') ? Promise.resolve(DRAFT) : null; });
  await g.press('+ New workflow'); await g.type('#ws-wish', 'a weekly digest of AI news'); await g.press('Set it up for me');
  assert.equal(g.$('#ws-name').value, 'AI digest'); await wait(600);
  const h = await open(), row = [...h.$('.ws-list').querySelectorAll('[data-resume]')].find(b => /AI digest/.test(b.textContent));
  await h.press('[data-resume="' + row.dataset.resume + '"]'); await h.press('Inbox');
  assert.equal(h.$('#ws-run-input').value, 'This week in AI.'); h.close();
  await g.press('[data-strip="undo-set-up"]'); await wait(600);
  assert.doesNotMatch(store.get('starnet.workflow-inbox.v1') || '', /This week in AI/);

  // a step whose model failed says why in the chat's words; a reason Friendly cannot name stays as the station said it
  const friendly = require('../frontend/app/friendlyerror.js');
  global.Friendly = friendly.Friendly || friendly;
  const said = SM.plainWhy('NOVA failed: openrouter http 402 — {"error":{"message":"Insufficient credits"}}');
  assert.match(said, /^NOVA could not finish\. Your OpenRouter account is out of credit/);
  assert.doesNotMatch(said, /http|402|\{/);
  for (const kept of ['NOVA failed: a reason nobody knows', 'the line reached its $2.00 limit', 'not sent on: no desk', '']) assert.equal(SM.plainWhy(kept), kept);

  // r6bad-7 (12-24): the station's own sentences name the agent by its inner id; every one of them says the name here
  const { lineStop } = require('../sidecar/routing/line-fire.js'), crew = { rhea: 'RHEA', agent: 'NOVA', ag_x1: 'Mail desk' };
  global.App = { agentName: id => crew[id] || null };
  assert.match(SM.plainWhy('agent failed: openrouter http 402 — {"error":{"message":"Insufficient credits"}}'), /^NOVA could not finish\. Your OpenRouter account is out of credit/);
  for (const code of ['stage_failed', 'stage_incomplete', 'stage_empty', 'stopped', 'station_fault', 'restart', 'wrong_line', 'no_outbox']) for (const id of Object.keys(crew)) {
    const now = SM.plainWhy(lineStop(code, { agent: id, error: 'a reason nobody knows', maxUsd: 1 }).why);
    assert.ok(now.includes(crew[id]) && !new RegExp('(^|\\s)' + id + '(\\s|$)').test(now), code + ' names ' + crew[id] + ': ' + now);
  }
  assert.equal(SM.plainWhy('ghost failed: a reason nobody knows'), 'ghost failed: a reason nobody knows');   // nobody on the crew: as the station said it
  delete global.App;

  console.log('work-draft-restart: unsaved workflows survive a restart, without keys, bounded, per station; Last run is the last run');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
