'use strict';
/* node test/work-review-words.test.js: what was typed in a change review or an Inbox choice stays what the person made it
   (0.17.0 release hold, R12-20 to R12-23, 12-23).

   Four ways words went wrong, each found by driving real pages over one browser storage:
     two windows with the same change review open wrote their texts over each other without end, and the typed one could lose;
     a request typed under "Review steps", or while improving one step, was gone after Back;
     with the storage full, choosing one of two Inbox texts undid itself half a second later;
     "Keep the text above" with an emptied box deleted the other window's text everywhere. */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const workWindow = require('./helpers/work-window'), Edit = require('../sidecar/workflow-edit');
const Workstreams = require('../frontend/app/workstreams.js');
const model = new Function('localStorage', 'Workstreams', 'module', fs.readFileSync(path.join(__dirname, '../frontend/app/stripmodel.js'), 'utf8') + ';return StripModel;');
const wait = ms => new Promise(r => setTimeout(r, ms));
const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
const kept = kind => JSON.parse(store.get('starnet.workflow-' + kind + '.v1') || '{"drafts":[]}').drafts, store = new Map(), windows = new Set();
let limit = Infinity, tell = false, jobs = null;
const size = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
const fresh = () => { for (const w of windows) w.over = true; windows.clear(); store.clear(); limit = Infinity; tell = false; jobs = null; };

async function open(setup) {
  const heard = {}; let w = null;
  const localStorage = {
    getItem: k => !w.over && store.has(k) ? store.get(k) : null,
    setItem(k, v) {
      if (w.over) return;
      if (size() + v.length - (store.has(k) ? store.get(k).length : -k.length) > limit) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      if (store.get(k) === v) return;
      store.set(k, v); w.writes++;
      if (tell) for (const o of windows) if (o !== w) setTimeout(() => o.heard.storage({ key: k }), 0);
    }
  };
  w = workWindow({ scripts: ['workflowedit'], globals: { Workstreams, StripModel: model(localStorage, Workstreams), QuitGuard: { hold: (who, on) => { w.unkept = on; } }, addEventListener: (n, f) => { heard[n] = f; } } });
  w.heard = heard; w.writes = 0; w.pickedRoom = null; windows.add(w);
  w.close = () => { heard.pagehide(); w.over = true; windows.delete(w); };
  w.key = w.save('Weekly digest', TASKS);
  setup?.(w);
  w.win.openHome(); await w.settle();
  return w;
}
// a schedule that sends its own request, in the one station all windows talk to
function scheduled(w) {
  jobs ||= [{ id: 'job1', name: 'Monday sales', agentId: 'orion', dockId: w.line(w.key).steps[0].id, runsLine: true, prompt: 'Include sales for New York.',
    schedule: { kind: 'cron', expr: '0 9 * * 1' }, nextRunAt: new Date(Date.now() + 864e5).toISOString(), enabled: true, state: 'scheduled' }];
  const read = () => ({ status: 'ok', doc: { station: w.elsewhere || w.st.serialize() } }), plan = () => w.env.Pipeline.compileRoutingPlan(w.st.projectGeometry());
  const ctx = { now: Date.now, running: () => false, jobs: () => jobs, read, scan: () => ({ ok: true }), degraded: () => false, hasAgent: () => true, parseAgent: v => v, leases: new Map(),
    withCronWrite: async f => { jobs = Edit.bind(f(jobs), read, plan); } };
  w.reply = (u, b) => b?.workflowEdit ? new Promise((done, no) => Edit.handle(b.workflowEdit, { ...ctx, json: (status, j) => done({ __status: status, ...j }) }).catch(no)) :
    w.elsewhere && u.includes('/api/save') ? { ok: true, save: { station: w.elsewhere } } : null;   // what another window saved there
  w.changed = text => {   // the steps change on the floor, without a review
    jobs = Edit.bind(jobs, read, plan);
    const row = w.line(w.key).route.row, r = w.ctx.WorkRoutes.change(w.st, w.env, { ...row, routeVersion: JSON.stringify(row), tasks: row.tasks.map((t, i) => i ? t : { ...t, text }) }, 'saved', w.key);
    assert.ok(r.ok, r.msg);
    w.ctx.World.startFacts = () => ({ cron: { enabled: true, jobs: (jobs || []).map(j => Edit.stepsChanged(plan)(j) ? { ...j, stepsChanged: true } : j) } });
  };
}
const row = w => w.press('[data-route="' + w.key + '"]');
const box = w => w.$('#ws-request-0')?.value;
const status = w => { const n = w.$('[data-route="' + w.key + '"]'); assert.ok(n, 'the workflow is listed'); return n.textContent; };
async function editStep(w, text) { await row(w); if (!w.$('#ws-purpose')) await w.press('[data-strip="instructions"]'); await w.type('#ws-purpose', text); }
const inbox = async w => { w.win.openHome(); await w.settle(); await row(w); if (!w.$('#ws-run-input')) await w.press('[data-strip="run"]'); };
const others = w => w.doc.documentElement.querySelectorAll('.ws-page .ws-received .ws-value').map(n => n.textContent);

(async () => {
  /* ---- one change review open in two windows ---- */
  for (const last of ['typed', 'idle']) {
    fresh(); tell = true;
    const a = await open(scheduled); await editStep(a, 'Summarize only the Boston notes.'); await wait(600);
    const b = await open(scheduled); await row(b);
    await a.press('Save changes'); await b.press('Save changes');
    assert.deepEqual([box(a), box(b)], ['Include sales for New York.', 'Include sales for New York.'], 'both windows show the same review');
    const before = a.writes + b.writes;
    await a.type('#ws-request-0', 'Include sales for Boston.'); await wait(1800);
    assert.equal(a.writes + b.writes - before, 1, 'typed once, written once: two windows never answer each other for ever');
    assert.deepEqual([box(a), box(b)], ['Include sales for Boston.', 'Include sales for Boston.'], 'and the other window follows');
    // typed back to the saved request: that counts as typing too, and there is nothing to keep then
    await b.type('#ws-request-0', 'Include sales for New York.'); await wait(900);
    assert.equal(box(a), 'Include sales for New York.', 'words taken back are taken back in both');
    await b.type('#ws-request-0', 'Include sales for Denver.'); await wait(900);
    for (const w of last === 'typed' ? [a, b] : [b, a]) { w.close(); await wait(50); }
    const c = await open(scheduled); await row(c); await c.press('Save changes');
    assert.equal(box(c), 'Include sales for Denver.', 'opened again, the newest words stand there (' + last + ' window closed last)');
  }

  /* ---- "Review steps": nothing but the request was typed ---- */
  {
    fresh();
    const waits = w => { scheduled(w); w.changed('Summarize only the Boston notes.'); };
    let a = await open(waits); await row(a); await a.press('Review steps');
    assert.equal(box(a), 'Include sales for New York.');
    const quiet = status(await open(waits));
    await a.type('#ws-request-0', 'Include sales for Boston.'); await a.press('‹ Back'); await a.press('‹ Work'); await wait(600);
    assert.equal(status(a), quiet, 'the steps are saved: the list does not call them unsaved');
    await row(a); await a.press('Review steps');
    assert.equal(box(a), 'Include sales for Boston.', 'Back, the list and the review again: the words are there');
    a.close(); a = await open(waits); await row(a);
    await a.press('Review steps');
    assert.equal(box(a), 'Include sales for Boston.', 'with the words');
    // the steps change once more meanwhile: the review shows the new ones, never the ones the words were typed beside
    a.close(); a = await open(w => { scheduled(w); w.changed('Summarize only the Denver notes.'); }); await row(a); await a.press('Review steps');
    assert.match(a.text(), /Summarize only the Denver notes\./); assert.doesNotMatch(a.text(), /only the Boston notes/);
    assert.equal(box(a), 'Include sales for Boston.');
    assert.match(a.text(), /Typed for your schedule, not saved yet:.*Saved nowInclude sales for New York\.Use this text/, 'named as what it is, with the saved request beside it');
    await a.press('Apply changes'); await a.settle(); await wait(600);
    assert.match(a.text(), /This request was typed earlier and is not saved yet\. Choose what runs ask for\./);
    assert.equal(jobs[0].prompt, 'Include sales for New York.', 'words from before a restart are never saved without a choice');
    await a.press('Keep the typed text'); await a.press('Apply changes'); await a.settle(); await wait(600);
    assert.equal(jobs[0].prompt, 'Include sales for Boston.', 'applied: the schedule asks for it');
    assert.deepEqual([kept('requests'), kept('drafts')], [[], []], 'and nothing is left waiting');
    // another window that only shows the workflow never brings a draft about
    fresh(); tell = true;
    a = await open(waits); const b = await open(waits); await row(a); await row(b); await a.press('Review steps'); await b.press('Review steps');
    await a.type('#ws-request-0', 'Include sales for Boston.'); await wait(900);
    assert.deepEqual([box(b), kept('requests').length, kept('drafts')], ['Include sales for Boston.', 1, []], 'one text, in both, and no step counts as changed');
    // it could not be kept: the review itself says so
    limit = size(); await a.type('#ws-request-0', 'Include sales for Boston, Denver and every other place in the list.'); await wait(500);
    assert.equal(a.unkept, true); await a.press('Keep this request');
    assert.match(a.text(), /Apply to future runs\?Could not keep your changes on this computer\. Save them before you close StarNet\./, 'said where it was typed');
    assert.equal(a.text().split('Could not keep your changes').length, 2, 'and once');
  }

  /* ---- a request with a key in it, a schedule that is gone, another window's save ---- */
  {
    const keyed = w => { scheduled(w); jobs[0].prompt = 'Fetch sales with api_key=sk-ant-' + 'abcdefgh12345678 for New York.'; w.changed('Summarize only the Boston notes.'); };
    fresh(); tell = true;
    let a = await open(keyed); const b = await open(keyed); await row(a); await a.press('Review steps');
    const typed = box(a).replace('New York', 'Boston');
    await a.type('#ws-request-0', typed); await wait(600);
    await row(b); await b.press('Review steps'); await wait(600);
    assert.equal(box(a), typed, 'opening the review in a second window leaves the words in the first');
    assert.equal(box(b), 'Fetch sales with api_key=' + Workstreams.KEY_GONE + ' for Boston.', 'which are there too, without the key');
    await b.press('Keep the typed text'); await b.press('Apply changes'); await b.settle();
    assert.match(b.text(), /A key is missing in this request\. Paste it again\./); assert.match(jobs[0].prompt, /New York/, 'a request without its key is not saved');
    for (const w of [b, a]) { w.close(); await wait(50); }
    a = await open(keyed); await row(a); await a.press('Review steps');
    assert.match(box(a), /for Boston\.$/, 'and after a restart');

    // the schedule was removed while the words could not be kept: nothing is left to save, so nothing is asked
    fresh();
    a = await open(scheduled); await editStep(a, 'Summarize only the Boston notes.'); await wait(600); await a.press('Save changes');
    limit = size(); await a.type('#ws-request-0', 'Include sales for Boston and every other place in the list.'); await wait(600);
    assert.equal(a.unkept, true); await a.press('‹ Back');
    jobs = []; await a.press('Save changes'); await a.settle(); await wait(600);
    assert.equal(a.unkept, false, 'saved: no words are left that a person could still save');
    assert.doesNotMatch(a.text(), /Could not keep your changes/);

    // another window saves the workflow while a typed request waits for its review
    fresh();
    const waits = w => { scheduled(w); w.changed('Summarize only the Boston notes.'); };
    a = await open(waits); await row(a); await a.press('Review steps'); await a.type('#ws-request-0', 'Include sales for Boston.'); await a.press('‹ Back'); await wait(600);
    a.elsewhere = a.st.serialize(); a.elsewhere.meta.workflows.find(r => r.id === a.key).tasks[1].text = 'Polish it twice.';
    await a.press('Review steps'); await a.settle(); await wait(100);   // the page takes that save in first
    if (box(a) == null) await a.press('Review steps');
    assert.match(a.text(), /Polish it twice\./, 'the steps as the other window saved them');
    assert.equal(box(a), 'Include sales for Boston.', 'with the words typed before');
    fresh(); tell = true;
    a = await open(waits); const c = await open(waits); await row(a); await a.press('Review steps');
    await a.type('#ws-request-0', 'Include sales for Boston.'); await editStep(c, 'Summarize only the Denver notes.'); await wait(1200);   // both at once
    c.win.openHome(); await c.settle();
    assert.match(status(c), /Unsaved changes/);
    // R13-1: in the window that shows this workflow's page, a typed request must not take the place of those unsaved steps
    await a.press('‹ Back'); await a.press('Review steps'); await a.type('#ws-request-0', 'Include sales for Chicago.'); await a.press('‹ Back'); await a.press('‹ Work'); await wait(900);
    assert.deepEqual(kept('drafts').map(r => r.tasks[0].text), ['Summarize only the Denver notes.'], 'the steps typed in the other window are still kept');
    assert.match(status(c), /Unsaved changes/);
    assert.doesNotMatch(c.text(), /Other version/, 'a mere request is no other version of the workflow');
  }

  /* ---- two windows that did not hear of each other, and a key that was replaced ---- */
  {
    fresh();
    const waits = w => { scheduled(w); w.changed('Summarize only the Boston notes.'); };
    const a = await open(waits), b = await open(waits);
    for (const w of [a, b]) { await row(w); await w.press('Review steps'); }
    await wait(600);   // from here on neither looks at the storage by itself
    await a.type('#ws-request-0', 'Include sales for Boston.'); await wait(600); await b.type('#ws-request-0', 'Include sales for Denver.'); await wait(600);
    assert.equal(box(b), 'Include sales for Denver.');
    assert.match(b.text(), /Also typed, not saved yetInclude sales for Boston\.Use this text/, 'both texts are there to read');
    await b.press('Apply changes');
    assert.match(b.text(), /Choose what runs ask for first\./); assert.equal(jobs[0].prompt, 'Include sales for New York.', 'and nothing is saved before a person chose');
    await b.press('Use this text');
    assert.equal(box(b), 'Include sales for Boston.'); assert.match(b.text(), /Also typed, not saved yetInclude sales for Denver\./, 'the two trade places');
    await b.press('Apply changes'); await b.settle(); await wait(600);   // "Use this text" is the choice
    assert.deepEqual([jobs[0].prompt, kept('requests')], ['Include sales for Boston.', []], 'the chosen one is saved');

    fresh();
    const key = n => 'Fetch sales with api_key=sk-ant-' + n + 'abcdefgh12345678 for New York.';
    const c = await open(w => { scheduled(w); jobs[0].prompt = key(1); w.changed('Summarize only the Boston notes.'); }); await row(c); await c.press('Review steps');
    await c.type('#ws-request-0', key(1).replace('New York', 'Boston')); await c.press('‹ Back');
    jobs[0].prompt = key(2);   // replaced in SCHEDULES
    await c.press('Review steps');
    assert.equal(box(c), key(2), 'R13-6: a text with the old key in it never comes back over the new key');

    // R13-5: with the storage full, the words are asked about as long as their schedule is there, whatever page shows
    fresh();
    const d = await open(waits);
    await row(d); await d.press('Review steps'); limit = size();
    await d.type('#ws-request-0', 'Include sales for Boston and every other place in the list.'); await d.press('‹ Back'); await d.press('‹ Work'); await wait(600);
    assert.equal(d.unkept, true); assert.match(d.text(), /Could not keep your changes/);
    const facts = list => { d.ctx.World.startFacts = () => ({ cron: { enabled: true, jobs: list } }); d.heard.storage({ key: null }); };
    facts(jobs); assert.equal(d.unkept, true, 'also while nothing waits for a review: the words still stand on this page');
    facts([]); assert.equal(d.unkept, false, 'the schedule is gone: they could be saved nowhere');
  }

  /* ---- the steps or the request change in another window while a review stands open (Codex on c56ba7999, R12-42 to R12-45) ---- */
  {
    // the steps were edited: this review shows the old ones and saves nothing, and it says so
    fresh(); tell = true;
    const a = await open(scheduled); await editStep(a, 'Collect Boston.'); await wait(600);
    const b = await open(scheduled); await row(b); await b.press('Save changes');
    await a.type('#ws-purpose', 'Collect Chicago.'); await wait(900);
    assert.match(b.text(), /The steps changed in another window\. Go back and review them again\./);
    assert.match(b.text(), /ORION Collect Chicago\./, 'the steps as they are now'); assert.doesNotMatch(b.text(), /Collect Boston/);
    assert.equal(b.$('[data-strip="edit-apply"]'), null, 'and no key that would do nothing');
    await b.press('‹ Back'); assert.equal(b.$('#ws-purpose').value, 'Collect Chicago.');
    await b.press('Save changes'); await b.press('Keep this request'); await b.press('Apply changes'); await b.settle();
    assert.equal(b.line(b.key).steps[0].brief, 'Collect Chicago.', 'reviewed again, saved');

    // the steps were undone there, by somebody who never saw the request typed here
    fresh(); tell = true;
    const c = await open(scheduled); await editStep(c, 'Collect Boston.'); await wait(600);
    const d = await open(scheduled); await row(d);
    await c.press('Save changes'); await c.type('#ws-request-0', 'Boston market.'); await wait(900);
    await d.press('•••'); await d.press('Undo changes'); await wait(900);
    assert.deepEqual([box(c), kept('requests').map(r => r.text)], ['Boston market.', ['Boston market.']], 'the typed request stays, on the page and on the computer');
    assert.match(c.text(), /saved or undone in another window/); assert.equal(c.$('[data-strip="edit-apply"]'), null, 'the undone step cannot be saved from here');

    // "Use step 1 only" was chosen before the other window typed: the choice asks again, and nothing typed is lost
    fresh(); tell = true;
    const e = await open(scheduled); await editStep(e, 'Collect Boston.'); await wait(600);
    const f = await open(scheduled); await row(f); await e.press('Save changes'); await f.press('Save changes');
    await e.press('Use step 1 only'); await f.type('#ws-request-0', 'Boston market.'); await wait(900);
    if (e.$('[data-strip="edit-apply"]')) await e.press('Apply changes');
    await e.settle(); await wait(600);
    assert.match(e.text(), /This request changed in another window\. Choose what runs ask for\./);
    assert.deepEqual([box(e), box(f), jobs[0].prompt], ['Boston market.', 'Boston market.', 'Include sales for New York.'], 'both windows show the new words, and nothing was saved');
    await e.press('Use step 1 only'); await e.press('Apply changes'); await e.settle(); await wait(600);
    assert.equal(jobs[0].prompt, 'Collect Boston.', 'chosen with the words in view: done');

    // the request itself was replaced in SCHEDULES: words for the older one never push out words for the newer one
    fresh(); tell = true;
    const waits = w => { scheduled(w); w.changed('Summarize only the Boston notes.'); };
    const g = await open(waits), h = await open(waits); await row(g); await g.press('Review steps');
    jobs[0].prompt = 'Include sales for Chicago.';
    await row(h); await h.press('Review steps'); await h.type('#ws-request-0', 'Include sales for Chicago, by shop.'); await wait(900);
    await g.type('#ws-request-0', 'Include sales for New York and Boston.'); await wait(900);
    assert.match(h.text(), /Typed before this request changed.*Include sales for Chicago, by shop\./, 'both are there to read');
    assert.deepEqual(kept('requests').map(r => [r.text, r.others]), [['Include sales for New York and Boston.', ['Include sales for Chicago, by shop.']]]);
  }

  /* ---- Undo changes takes along only what belongs to those steps ---- */
  {
    // two versions of the steps are waiting: undoing one leaves the request typed beside the other
    fresh();
    const a = await open(scheduled), b = await open(scheduled);
    await editStep(a, 'Collect Boston.'); await editStep(b, 'Collect Chicago.'); await wait(1000); a.close(); b.close();
    const w = await open(scheduled); await row(w); const first = w.$('#ws-purpose').value;
    await w.press('Save changes'); await w.type('#ws-request-0', 'Market analysis.'); await w.press('‹ Back'); await w.press('‹ Work'); await wait(600);
    await w.press('[data-resume]'); assert.notEqual(w.$('#ws-purpose').value, first, 'the other version');
    await w.press('•••'); await w.press('Undo changes'); await wait(600);
    assert.deepEqual([kept('requests').map(r => r.text), kept('drafts').map(r => r.tasks[0].text)], [['Market analysis.'], [first]], 'the first version and its request are still there');
    w.win.openHome(); await w.settle(); await w.press(w.$('[data-resume]') ? '[data-resume]' : '[data-route]'); await w.press('Save changes'); assert.equal(box(w), 'Market analysis.');
    // undoing the last one takes along what was typed for it here
    await w.press('‹ Back'); await w.press('•••'); await w.press('Undo changes'); await wait(600);
    assert.deepEqual([kept('requests'), kept('drafts')], [[], []]);

    // the schedule waits for its review: a stray edit that is undone has nothing to do with the words for that review
    fresh();
    const s = await open(w => { scheduled(w); w.changed('Summarize only the Boston notes.'); }); await row(s); await s.press('Review steps');
    await s.type('#ws-request-0', 'Include sales for Boston.'); await s.press('‹ Back'); await wait(600);
    if (!s.$('#ws-purpose')) await s.press('[data-strip="instructions"]');
    await s.type('#ws-purpose', 'A stray edit.'); await wait(600); await s.press('•••'); await s.press('Undo changes'); await wait(600);
    assert.deepEqual(kept('requests').map(r => r.text), ['Include sales for Boston.']);
    await s.press('Review steps'); assert.equal(box(s), 'Include sales for Boston.');
  }

  /* ---- words of an undone change never pass for the schedule's own request (fifth read, R12-56) ---- */
  {
    const second = async (w, text) => { w.win.openHome(); await w.settle(); await row(w); await w.press('2LUNA'); if (!w.$('#ws-purpose')) await w.press('[data-strip="instructions"]'); await w.type('#ws-purpose', text); };
    // one window: typed, closed, opened again, undone; later only step 2 changes
    fresh();
    let a = await open(scheduled); await editStep(a, 'Collect Boston.'); await a.press('Save changes'); await a.type('#ws-request-0', 'Only Boston, for Friday.'); await wait(600); a.close();
    a = await open(scheduled); await row(a); await a.press('•••'); await a.press('Undo changes'); await wait(600);
    await second(a, 'Polish it twice.'); await a.press('Save changes');
    assert.doesNotMatch(a.text(), /also sends its own request:Only Boston/); assert.match(a.text(), /not saved yet:.*Saved nowInclude sales for New York\./);
    await a.press('Apply changes'); await a.settle(); assert.equal(jobs[0].prompt, 'Include sales for New York.', 'nothing goes along that nobody chose');
    await a.press('Use this text'); assert.equal(box(a), 'Include sales for New York.', 'back to the saved request in one press');
    await a.press('Apply changes'); await a.settle(); await wait(600);
    assert.deepEqual([jobs[0].prompt, a.line(a.key).steps[1].brief, kept('requests')], ['Include sales for New York.', 'Polish it twice.', []]);

    // two windows: typed in one, undone in the other, which never saw the words
    fresh(); tell = true;
    const b = await open(scheduled); await editStep(b, 'Collect Boston.'); await wait(600); const c = await open(scheduled); await row(c);
    await b.press('Save changes'); await b.type('#ws-request-0', 'Typed in the other window.'); await b.press('‹ Back'); await wait(700);
    await c.press('•••'); await c.press('Undo changes'); await wait(900);
    await second(c, 'Polish it twice.'); await c.press('Save changes'); await c.press('Apply changes'); await c.settle();
    assert.equal(jobs[0].prompt, 'Include sales for New York.');

    // a review that was left without Back holds nothing: words the other window saw and undid stay undone
    fresh(); tell = true;
    const d = await open(scheduled); await editStep(d, 'Collect Boston.'); await wait(600); const e = await open(scheduled); await row(e);
    await d.press('Save changes'); await d.type('#ws-request-0', 'Boston market.'); d.win.openHome(); await d.settle(); await wait(700);
    await e.press('Save changes'); assert.equal(box(e), 'Boston market.'); await e.press('‹ Back'); await e.press('•••'); await e.press('Undo changes'); await wait(1500);
    assert.deepEqual(kept('requests'), []);

    // steps that changed and changed back: the review says nothing old
    fresh(); tell = true;
    const f = await open(scheduled); await editStep(f, 'Collect Boston.'); await wait(600); const g = await open(scheduled); await row(g); await g.press('Save changes');
    await f.type('#ws-purpose', 'Collect Chicago.'); await wait(900); assert.match(g.text(), /The steps changed in another window/);
    await f.type('#ws-purpose', 'Collect Boston.'); await wait(900); assert.doesNotMatch(g.text(), /changed in another window/); assert.ok(g.$('[data-strip="edit-apply"]'));
  }

  /* ---- what the review calls the text in its box is true (sixth read, R12-62 to R12-64) ---- */
  {
    // both reviews open: the other window's words come into this box as not saved, with the saved request beside them
    fresh(); tell = true;
    const beside = w => w.doc.documentElement.querySelectorAll('.ws-own-other').map(n => n.textContent);
    const waits = w => { scheduled(w); w.changed('Summarize only the Boston notes.'); };
    const a = await open(waits), b = await open(waits); for (const w of [a, b]) { await row(w); await w.press('Review steps'); }
    await b.type('#ws-request-0', 'Typed in the other window.'); await wait(900);
    assert.equal(box(a), 'Typed in the other window.');
    assert.doesNotMatch(a.text(), /also sends its own request:/); assert.match(a.text(), /Typed for your schedule, not saved yet:.*Saved nowInclude sales for New York\./);
    // to the saved request and back, over and over: each text is there once
    for (let i = 0; i < 3; i++) {
      await a.press('Use this text'); assert.deepEqual([box(a), beside(a)], ['Include sales for New York.', ['Typed in the other window.']]);
      await a.press('Use this text'); assert.deepEqual([box(a), beside(a)], ['Typed in the other window.', ['Include sales for New York.']], 'the saved one, once');
      assert.match(a.text(), /Saved nowInclude sales for New York\./); assert.doesNotMatch(a.text(), /Also typed/);
    }
    // saved from the other window first: the late Apply here is refused, and changes nothing
    await wait(900); await b.press('Use step 1 only'); await b.press('Apply changes'); await b.settle(); await wait(900);
    assert.equal(jobs[0].prompt, 'Summarize only the Boston notes.');
    if (a.$('[data-strip="edit-own:0"]')) await a.press('[data-strip="edit-own:0"]');
    await a.press('Apply changes'); await a.settle();
    assert.equal(jobs[0].prompt, 'Summarize only the Boston notes.', 'the other window was first');
    assert.match(a.text(), /changed|again/i, 'and this one says so: ' + a.text().slice(0, 300));
  }
  {
    // words from before a restart, typed on here, while another window saves another request: this review is over and calls no old request the saved one
    fresh(); tell = true;
    let a = await open(scheduled); await editStep(a, 'Summarize only the Boston notes.'); await a.press('Save changes');
    await a.type('#ws-request-0', 'Only Boston.'); await wait(600); a.close();
    const b = await open(scheduled); await row(b); await b.press('Save changes');
    assert.match(b.text(), /Typed for your schedule, not saved yet:.*Saved nowInclude sales for New York\./);
    await b.type('#ws-request-0', 'Only Boston, and Rome.'); await wait(600);
    a = await open(scheduled); await row(a); await a.press('Save changes'); await a.type('#ws-request-0', 'Include Chicago.');
    await wait(100); await a.press('[data-strip="edit-own:0"]'); await a.press('Apply changes'); await a.settle(); await wait(1100);
    assert.equal(jobs[0].prompt, 'Include Chicago.');
    assert.match(b.text(), /This change was saved or undone in another window/); assert.equal(box(b), 'Only Boston, and Rome.', 'what was typed stays to read');
    assert.doesNotMatch(b.text(), /Saved now|New York/);
  }

  /* ---- the Inbox choice ---- */
  {
    fresh();
    const a = await open(), b = await open(); await inbox(a); await inbox(b); await wait(500);
    await b.type('#ws-run-input', 'Use Chicago.'); await wait(500);
    limit = size() + 10;
    await a.type('#ws-run-input', 'Use Boston, and check every number twice before you write.'); await wait(500);
    assert.deepEqual([others(a), !!a.$('[data-strip="start-run"]')], [['Use Chicago.'], false], 'two texts, a full storage: nothing runs before the choice');
    await a.press('Keep the text above'); await wait(1000);
    assert.deepEqual([others(a), !!a.$('[data-strip="start-run"]')], [[], true], 'the choice stands, although it could not be kept');
    assert.equal(a.unkept, true, 'and Work knows that it is on this page only');
    limit = Infinity; await wait(5200);
    assert.deepEqual(JSON.parse(store.get('starnet.workflow-inbox.v1')).drafts.map(r => [r.text, r.others]), [['Use Boston, and check every number twice before you write.', undefined]], 'room again: the chosen text is the one that is kept');
  }
  {
    fresh(); tell = true;
    const a = await open(), b = await open(); await inbox(a); await inbox(b); await wait(500);
    await a.type('#ws-run-input', 'Use Boston.'); await b.type('#ws-run-input', 'A long careful text.'); await wait(1200);
    const key = n => a.$('[data-strip="inbox-' + n + '"]');
    assert.deepEqual([key('mine').disabled, key('all').disabled, key('all').textContent], [false, false, 'Use both']);
    await a.type('#ws-run-input', '');
    assert.deepEqual([key('mine').disabled, key('all').disabled, key('all').textContent], [true, true, 'Use all'], 'an emptied box: there is no text above to keep');
    key('mine').disabled = false; await a.press('Keep the text above'); await wait(700);
    assert.deepEqual([others(a), b.$('#ws-run-input').value], [['A long careful text.'], 'A long careful text.'], 'and pressing it all the same deletes nothing');
    await a.type('#ws-run-input', 'Use Denver.');
    assert.deepEqual([key('mine').disabled, key('all').disabled, key('all').textContent], [false, false, 'Use both'], 'typed again: the keys are back at once');
  }
  console.log('work-review-words: reviews in two windows, words left with Back, and the Inbox choice passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
