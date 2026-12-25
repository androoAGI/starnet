'use strict';
/* node test/work-page-words.test.js: what a workflow's own page says and offers (0.17.0 release hold, W8 and W10 to W21, 12-24).
   Real window, real Work view, real station (test/helpers/work-window.js). */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const workWindow = require('./helpers/work-window');

const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
const BUILD = fs.readFileSync(path.join(__dirname, '../frontend/app/build.js'), 'utf8');
globalThis.Friendly = require('../frontend/app/friendlyerror.js');   // the page's words for a provider's error
async function start({ kind = 'save', tasks = TASKS, ...opts } = {}) {
  const w = workWindow(opts);
  w.pickedRoom = null;
  w.key = w[kind]('Weekly digest', tasks);
  w.open = async () => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); };
  // a line from the Build Library, with roles: a review loop (build_test) or a straight one (research_line)
  w.shelf = (id, crew = []) => {
    for (let y = 0; y < 60; y++) for (let x = 0; x < 90; x++) {
      const was = w.win._floor().lines.map(l => l.key);
      if (!w.env.LineEdit.placeBlueprint(w.st, id, { x, y }).ok) continue;
      const l = w.win._floor().lines.find(l => !was.includes(l.key));
      l.steps.forEach((s, i) => { if (crew[i]) { w.st.assignPropAgent(s.id, crew[i]); w.st.setPropBrief(s.id, 'Do part ' + (i + 1) + '.'); } });
      return l.key;
    }
    throw Error('no space for ' + id);
  };
  w.alert = () => w.$('[role="alert"]')?.textContent || '';
  w.foot = () => w.$('footer')?.textContent || '';
  return w;
}

const ONE = 'a weekly digest of AI news', TWO = 'a poem for Monday';
const MADE = { ok: true, starter: 'research_line', name: 'AI digest', briefs: { RESEARCHER: 'Find the news.', WRITER: 'Write the digest.' }, job: 'This week in AI.', usd: .0021, model: 'pretend-1' };
// a window whose station holds the answer of "Set it up for me" back until the test gives it
async function wishes(opts) {
  const w = await start(opts); let done;
  w.reply = url => url.endsWith('/api/routing/line-draft') ? new Promise(go => { done = go; }) : null;
  w.answer = a => { done(a); return w.settle(); };
  return { w, ask: () => w.press('[data-strip="set-up"]'), key: () => w.$('[data-strip="set-up"]'), box: () => w.$('#ws-wish').value || w.$('#ws-wish').textContent,
    asked: () => w.posts.filter(p => p.url.endsWith('/api/routing/line-draft')).map(p => p.body.want),
    begin: async () => { w.win.openHome(); await w.settle(); await w.press('[data-strip="new"]'); await w.settle(); } };
}
const tests = {
  // r7work-5 (12-24): the list before this page said that the schedule waits, the workflow's own page did not
  async 'a schedule that waits says why on the page of its workflow'() {
    let jobs = [];
    const w = await start({ globals: { World: { syncPlan: () => Promise.resolve({ errors: [] }), bayLive: () => null, startFacts: () => ({ cron: { enabled: true, jobs }, lt: null, chans: null }) } } });
    await w.open();
    const job = { id: 'j', runsLine: true, enabled: true, state: 'scheduled', dockId: w.line(w.key).steps[0].id, waits: 'waits for your spending limits', waitsWhy: 'your saved spending limits could not be read, so this schedule does not run: set them again in SETTINGS › USAGE' };
    const foot = async list => { jobs = list; w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); return w.foot(); };
    assert.match(await foot([job]), /Your saved spending limits could not be read, so this schedule does not run: set them again in SETTINGS › USAGE\./);
    assert.doesNotMatch(await foot([{ ...job, enabled: false }]), /limits/, 'one that is switched off waits for nothing');
    assert.doesNotMatch(await foot([{ ...job, waits: undefined, waitsWhy: undefined }]), /limits/, 'and it goes when the limits are set');
  },
  // W8: any warning took the whole last line of the page away, with the keys in it
  async 'a warning leaves the keys at the foot of the page'() {
    const undo = { create: () => ({ canUndo: () => true, undo() {}, html: () => '', wire() {}, click: () => false, reset() {}, holds: () => false }) };
    const apps = { create: () => ({ pending: () => false, picker: () => '', result: () => '', close() {}, click() {}, target: () => '<button data-work-app="target">When done…</button>' }) };
    for (const [what, more, has] of [
      ['Undo of a coached step', { globals: { ImproveCommit: undo } }, /Undo/],
      ['the app its results go to', { globals: { AppsUI: {}, WorkflowApps: apps } }, /When done…/]]) {
      const w = await start(more);
      await w.open();
      assert.match(w.foot(), has, what + ' is there: ' + w.text().slice(-200));
      w.reply = url => url.includes('/api/cron') ? { __status: 500 } : null;
      await w.press('[data-strip="options"]'); await w.press('Archive workflow');
      assert.match(w.alert(), /Couldn’t check schedules\. Try again\./);
      assert.match(w.foot(), has, what + ' stays beside the warning');
      assert.doesNotMatch(w.foot(), /Couldn’t check/, 'the warning is said once');
    }
    // a save nobody confirmed, then another warning: the way to ask again stays, with its reason
    const w = await start(); await w.open();
    w.reply = url => url.includes('/api/save') ? { ok: true, save: { station: null } } : null;
    await w.press('Instructions'); await w.type('#ws-purpose', 'Summarize the notes in five bullets.'); await w.press('Save changes');
    assert.match(w.foot(), /Save unconfirmed\. Keep this window open\.Check again/);
    w.reply = url => url.includes('/api/save') ? { ok: true, save: { station: null } } : url.includes('/api/cron') ? { __status: 500 } : null;
    await w.press('[data-strip="options"]'); await w.press('Archive workflow');
    assert.match(w.alert(), /Couldn’t check schedules/);
    assert.match(w.foot(), /Save unconfirmed\. Keep this window open\.Check again/, 'still there: ' + w.foot());
  },
  // W12: the time beside the working step stood still between two steps, so a long step looked stuck
  async 'the time of the working step counts on, also when nothing else changes'() {
    for (const kind of ['save', 'place']) {
      let forMs = 6000, again = '';
      const w = await start({ kind, globals: { Chat: { retrySaid: id => id === 'r9' ? again : '' }, World: { syncPlan: () => Promise.resolve({ errors: [] }), bayLive: () => ({ state: 'working', agentId: 'orion', runId: 'r9', forMs }) } } });
      w.reply = url => url.endsWith('/api/routing/sample') ? new Promise(() => {}) : null;
      await w.open(); await w.press(w.$('[data-strip="run"]') ? '[data-strip="run"]' : '[data-strip="inbox"]');
      if (w.$('[data-strip="start-run"]')) await w.press('[data-strip="start-run"]');
      assert.match(w.foot(), /Step 1 of 2 · ORION is working · 6s/i, w.foot());
      const page = w.$('.ws-strip'), clock = w.$('footer [role="status"]');
      forMs = 65000; await new Promise(done => setTimeout(done, 1300));
      assert.match(w.foot(), /ORION is working · 1m 05s/i, kind + ': ' + w.foot());
      assert.ok(w.$('.ws-strip') === page && w.$('footer [role="status"]') === clock, 'the page was not drawn again for it');
      assert.equal(clock.getAttribute('aria-live'), 'off', 'and a screen reader is not told every second');
      // r6bad-9 (12-24): the internet was gone for two minutes and this line only counted on; the chat said which retry it was
      again = 'retry 3/6 in 5s (unreachable) — pretend-1'; await new Promise(done => setTimeout(done, 1300));
      assert.match(w.foot(), /ORION is working · 1m 05s · retry 3\/6 in 5s \(unreachable\) — pretend-1/i, kind + ': ' + w.foot());
      again = ''; await new Promise(done => setTimeout(done, 1300));
      assert.doesNotMatch(w.foot(), /retry/, 'and it goes when the answer comes');
      w.win.close?.();
    }
  },
  // W13: after Stop the page showed step 1 again, with the raw word "cancelled" over a face and no sentence
  async 'a run that did not deliver says how it ended, where, how long and at what cost, once, with Run again'() {
    for (const [end, says, tile] of [
      [{ status: 'stopped', error: 'LUNA was stopped', stop: { code: 'stopped', why: 'LUNA was stopped' }, ends: ['done', 'cancelled'] }, 'Last run stopped at step 2 of 2 · 1m 12s · $0.0090', 'Stopped'],
      [{ status: 'problem', error: 'LUNA failed: something odd', stop: { code: 'stage_failed', why: 'LUNA failed: something odd' }, ends: ['done', 'error'] }, 'Last run failed at step 2 of 2 · 1m 12s · $0.0090', 'Failed'],
      [{ status: 'problem', error: 'LUNA ran out of turns', stop: { code: 'stage_incomplete', why: 'x' }, ends: ['done', 'max_iters'] }, 'Last run ended at step 2 of 2: step limit · 1m 12s · $0.0090', 'Step limit'],
      [{ status: 'failed', error: 'the floor has a fault', ends: [] }, 'Last run didn’t start · 1m 12s', ''],
      [{ status: 'problem', error: 'LUNA failed: openrouter http 400 — Provider returned error', ends: ['done', 'error'] }, 'Last run failed at step 2 of 2 · 1m 12s · $0.0090', 'Failed']]) {
      const w = await start(), steps = w.line(w.key).steps, { ends, ...rest } = end;
      let done; w.reply = url => url.endsWith('/api/routing/sample') ? new Promise(go => { done = go; }) : null;
      await w.open(); await w.press('[data-strip="run"]'); await w.type('#ws-run-input', 'Notes about the harbor.'); await w.press('[data-strip="start-run"]');
      w.jobs.set('job-1', { id: 'job-1', line: w.key, name: 'Weekly digest', text: 'Notes about the harbor.', entry: 'sample', streamId: 's1', startedAt: 1000000, endedAt: 1072000, output: '', usd: ends.length ? .009 : 0, notes: [], ...rest,
        runs: ends.map((reason, i) => ({ runId: 'r' + i, dockId: steps[i].id, agentId: steps[i].agentId, reason })).reverse() });
      done({ ok: false, jobId: 'job-1' }); await w.settle();
      assert.ok(w.foot().startsWith(says), rest.status + ': ' + w.foot());
      assert.equal(w.text().split(says).length, 2, 'said once');
      assert.equal(w.keys().filter(k => k === 'Run again').length, 1);
      const small = w.$('.ws-tile[data-pos="1"] small')?.textContent || '';
      assert.equal(small, tile); assert.doesNotMatch(w.text(), /cancelled|max_iters/);
      if (ends.length) assert.equal(w.$('.ws-tile[data-pos="1"]').getAttribute('aria-pressed'), 'true', 'the step it ended at is open');
      // the reason stands once, in the output box of its step, not a second time above the steps (12-25); a stop is no fault and has none
      const box = w.$('#ws-output').textContent;
      assert.deepEqual([w.alert(), w.text().split(box).length], ['', 2], box);
      if (rest.status !== 'stopped') assert.match(box, /could not finish|ran out of turns|has a fault|odd/); else assert.match(box, /was stopped/);
      if (/http 400/.test(rest.error)) assert.equal(box, 'LUNA could not finish. The AI provider answered with an error: openrouter http 400 — Provider returned error.');
      await w.press('.ws-tile[data-pos="0"]');
      assert.ok(w.foot().startsWith(says) && w.keys().includes('Run again'), 'still there on another step');
    }
  },
  // W21: time and cost of a finished run were three presses away
  async 'a delivered result has its time and cost under it, and nothing about a run that never ended'() {
    const w = await start(), steps = w.line(w.key).steps;
    w.jobs.set('job-1', { id: 'job-1', line: w.key, name: 'Weekly digest', text: 'Notes.', entry: 'sample', streamId: 's1', status: 'delivered', outcome: 'delivered', startedAt: 1000000, endedAt: 1085000, output: 'The brief.', usd: .009, notes: [],
      runs: ['done', 'done'].map((reason, i) => ({ runId: 'r' + i, dockId: steps[i].id, agentId: steps[i].agentId, reason, outcome: 'succeeded' })).reverse() });
    await w.open();
    assert.match(w.text(), /The brief\./); assert.equal(w.$('.ws-spent')?.textContent, '1m 25s · $0.0090');
    await w.press('[data-strip="final"]'); assert.equal(w.$('.ws-spent')?.textContent, '1m 25s · $0.0090');
    await w.press('.ws-tile[data-pos="0"]'); assert.equal(w.$('.ws-spent'), null, 'one step is not the whole run');
    assert.doesNotMatch(w.foot(), /Last run/);
  },
  // W15: five boxes with a name each, and nowhere what each step is there for
  async 'the role of a step is in its hover tip and in the opened step, and the tile itself is unchanged'() {
    const w = await start(); w.key = w.shelf('research_line', ['orion', 'luna']); await w.open();
    const tile = i => w.$('.ws-tile[data-pos="' + i + '"]');
    assert.deepEqual([tile(0).getAttribute('title'), tile(1).getAttribute('title')], ['ORION · Researcher', 'LUNA · Writer']);
    assert.match(tile(0).getAttribute('aria-label'), /^Step 1 · Researcher · ORION/i);
    assert.equal(tile(0).textContent.replace(/\s+/g, ''), '1ORION', 'number, face and name, as before');
    assert.match(w.$('.ws-current').textContent, /1 · ORION.*Researcher · Passes to LUNA/i);
    await w.press('.ws-tile[data-pos="1"]'); assert.match(w.$('.ws-current').textContent, /2 · LUNA.*Writer · /i);
    const own = await start(); await own.open();   // made in Work: no role to name
    assert.doesNotMatch(own.$('.ws-current').textContent, /generalist/i); assert.ok(!own.$('.ws-tile[data-pos="0"]').getAttribute('title'));
  },
  // W10: a workflow with a review loop, or any picture out of the Build Library, had neither Run nor Repeat on its page
  async 'a workflow whose route is changed in Build is run and repeated from its page like every other one'() {
    for (const id of ['build_test', 'research_line']) {
      const opened = [], w = await start({ globals: { WorkflowPanel: { revealStarts: () => opened.push('starts') } } });
      w.key = w.shelf(id, ['orion', 'luna']); await w.open();
      assert.ok(w.$('[data-strip="run"]') && w.$('[data-strip="repeat"]') && w.$('[data-strip="advanced"]'), id + ': ' + w.keys().join(' | '));
      let done; w.reply = url => url.endsWith('/api/routing/sample') ? new Promise(go => { done = go; }) : null;
      await w.press('[data-strip="run"]');
      assert.ok(w.$('#ws-run-input'), 'its Inbox is open'); assert.ok(w.$('[data-strip="start-run"]').disabled, 'an empty job is not sent');
      assert.equal(w.$('#ws-require'), null, 'no setting here that only Build can keep'); assert.doesNotMatch(w.text(), /Leave blank/);
      await w.type('#ws-run-input', 'Build the harbor page.'); await w.press('[data-strip="start-run"]');
      const sent = w.posts.filter(p => p.url.endsWith('/api/routing/sample')).map(p => p.body);
      assert.equal(sent.length, 1); assert.equal(sent[0].line, w.key); assert.equal(sent[0].text, 'Build the harbor page.');
      const steps = w.line(w.key).steps;
      w.jobs.set('job-1', { id: 'job-1', line: w.key, name: 'x', text: sent[0].text, entry: 'sample', streamId: 's1', status: 'delivered', outcome: 'delivered', startedAt: 1000000, endedAt: 1085000, output: 'The page.', usd: .009, notes: [],
        runs: ['done', 'done'].map((reason, i) => ({ runId: 'r' + i, dockId: steps[i].id, agentId: steps[i].agentId, reason, outcome: 'succeeded' })).reverse() });
      done({ ok: true, jobId: 'job-1' }); await w.settle();
      assert.match(w.text(), /The page\./);
      await w.press('[data-strip="repeat"]'); assert.match(w.text(), /Start it by itself.*Opens its Inbox in Build/);
      await w.press('[data-strip="automatic"]'); await w.settle();
      assert.deepEqual(w.edits, [w.line(w.key).intakeId]); assert.deepEqual(opened, ['starts']);
    }
  },
  // W11: it said Saved in the list, and its page showed four boxes called AGENT and no word why nothing runs
  async 'a workflow that cannot run yet says so in the list and names what is missing on its page'() {
    const w = await start(); w.key = w.shelf('build_test'); w.win.openHome(); await w.settle();
    assert.match(w.$('[data-route="' + w.key + '"]').textContent, /Choose an agent/); assert.doesNotMatch(w.$('[data-route="' + w.key + '"]').textContent, /Saved/);
    await w.press('[data-route="' + w.key + '"]');
    assert.equal(w.$('.ws-need')?.textContent, 'Choose agents for steps 1 and 2 before it can run.Choose agents');
    assert.ok(!w.$('[data-strip="run"]') && !w.$('[data-strip="repeat"]'), 'and nothing is offered that cannot work');
    // an empty step is called by what it is there for, never AGENT, and its agent is chosen in the step itself: Work is not left for another page (12-25)
    const tile = n => w.$('.ws-tile[data-pos="' + n + '"] b').textContent, roles = w.line(w.key).steps.map(s => (s.label || s.role).toUpperCase());
    assert.deepEqual([tile(0), tile(1)], roles); assert.doesNotMatch(w.$('.ws-page').textContent, /AGENT/);
    await w.press('[data-strip="setup"]'); assert.ok(!w.$('[data-assign]') && w.$('.ws-pick [data-assign-strip="orion"]'), 'the agents stand in the first empty step: ' + w.text().slice(0, 200));
    await w.press('[data-assign-strip="orion"]');
    assert.equal(w.line(w.key).steps[0].agentId, 'orion'); assert.equal(tile(0), 'ORION');
    assert.ok(w.$('.ws-tile[data-pos="1"]').getAttribute('aria-pressed') === 'true' && w.$('.ws-pick [data-assign-strip="luna"]'), 'then the next empty one');
    await w.press('[data-assign-strip="luna"]');
    assert.equal(w.$('.ws-need'), null); assert.ok(w.$('[data-strip="run"]'), 'and it can run'); assert.equal(w.$('.ws-pick'), null);
    // the same workflow with its people but one step cut off
    const cut = await start(); cut.key = cut.shelf('research_line', ['orion', 'luna']);
    const last = cut.line(cut.key).outbox; cut.st.removeProp(last); cut.win.openHome(); await cut.settle();
    const row = cut.$('[data-strip="new"]') && cut.win._floor().lines.find(l => l.steps.length === 2 && l.steps[0].agentId === 'orion' && !l.route && !l.ready.ready);
    assert.match(cut.$('[data-route="' + row.key + '"]').textContent, /Needs setup/);
    await cut.press('[data-route="' + row.key + '"]');
    assert.match(cut.$('.ws-need').textContent, /^Before it can run: .*OUTBOX.*Finish setup ›$/); assert.doesNotMatch(cut.$('.ws-need').textContent, /STEP \d/);
    // everything there: nothing is said
    const whole = await start(); await whole.open(); assert.equal(whole.$('.ws-need'), null);
  },
  // W14: ten rows with a date each, and no way to tell which run was which
  async 'a row of the run history has the first line of its request and what it cost'() {
    const w = await start(), long = 'x'.repeat(300);
    [['Notes about the <harbor>.\nSecond line.', .0234], [long, 0], ['', 0]].forEach(([text, usd], i) => w.jobs.set('job-' + i, { id: 'job-' + i, line: w.key, name: 'x', text, status: i ? 'problem' : 'delivered', outcome: i ? 'stopped_short' : 'delivered',
      startedAt: 1000000 - i, endedAt: 1085000, output: '', usd, notes: [], runs: [], stages: [] }));
    await w.open(); await w.press('[data-strip="options"]');
    const rows = [0, 1, 2].map(i => w.$('[data-history="job-' + i + '"]').textContent);
    assert.match(rows[0], / · Delivered · \$0\.0234Notes about the <harbor>\.›$/); assert.doesNotMatch(rows[0], /Second/);
    assert.match(rows[1], / · Problemx{140}…›$/); assert.match(rows[2], / · Problem›$/);
  },
  // W20: the library of ready-made jobs had no door once one task existed
  async 'the foot of the list always has the task library'() {
    const opened = [], w = await start(); w.ctx.App.openRecipes = () => opened.push('library');
    w.win.openHome(); await w.settle();
    assert.match(w.$('.ws-links').textContent, /^Tasks ›Task library ›Automations ›$/); await w.press('[data-strip="library"]');
    assert.deepEqual(opened, ['library']);
  },
  // W7: + New workflow was an empty step and nothing else. 0.16.0 asked what it should make and wrote the steps
  async 'a new workflow can be described in words, and one press gives the empty page back'() {
    const w = await start(), WANT = 'a weekly digest of AI news'; let answer;
    w.reply = url => url.endsWith('/api/routing/line-draft') ? new Promise(go => { answer = go; }) : null;
    const asked = () => w.posts.filter(p => p.url.endsWith('/api/routing/line-draft')).map(p => p.body);
    const begin = async () => { w.win.openHome(); await w.settle(); await w.press('[data-strip="new"]'); await w.settle(); };
    const made = { ok: true, starter: 'research_line', name: 'AI digest', briefs: { RESEARCHER: 'Find the news.', WRITER: 'Write the digest.' }, job: 'This week in AI.', usd: .0021, model: 'pretend-1' };
    await begin(); assert.ok(w.$('#ws-purpose') && w.$('[data-strip="set-up"]').disabled); assert.match(w.text(), /What should it make\?/);
    await w.type('#ws-wish', WANT); assert.equal(asked().length, 0, 'typing asks nobody');
    await w.press('[data-strip="set-up"]'); assert.ok(w.$('[data-strip="set-up"]').disabled, 'and one press asks once');
    assert.equal(asked().length, 1, 'one call'); assert.equal(asked()[0].want, WANT);
    assert.deepEqual(asked()[0].starters.map(s => s.id).sort(), ['assembly_line', 'front_desk', 'research_line'], 'only steps that follow each other and promise no limit: this page draws no loop and keeps no limit');
    // refused: said in plain words, the words stay
    answer({ ok: false, error: 'the station\'s model did not answer with a workflow — try again, or pick one below' }); await w.settle();
    assert.match(w.text(), /Couldn’t set it up: the station's model did not answer with a workflow\. Try again, or write the steps yourself\./);
    assert.equal(w.$('#ws-wish').value || w.$('#ws-wish').textContent, WANT);
    await w.press('[data-strip="set-up"]'); answer(made); await w.settle();
    assert.equal(w.$('#ws-wish'), null); assert.equal(w.$('#ws-name').value, 'AI digest'); assert.equal(w.$('#ws-purpose').value || w.$('#ws-purpose').textContent, 'Find the news.');
    assert.match(w.foot(), /The steps are written · pretend-1 · \$0\.0021\. Nothing has run\./);
    await w.press('.ws-tile[data-pos="1"]'); assert.equal(w.$('#ws-purpose').value || w.$('#ws-purpose').textContent, 'Write the digest.');
    assert.equal(w.posts.filter(p => /sample|jobs|cron/.test(p.url)).length, 0, 'nothing ran');
    await w.press('[data-strip="undo-set-up"]');
    assert.equal(w.$('#ws-wish').value || w.$('#ws-wish').textContent, WANT); assert.equal(w.$('.ws-tile[data-pos="1"]'), null); assert.equal(w.$('#ws-name').value, '');
    // whoever left meanwhile finds it in Work, and what they are doing now is not touched
    await w.press('[data-strip="set-up"]'); w.win.openHome(); await w.settle(); answer(made); await w.settle();
    assert.match(w.$('.ws-list').textContent, /AI digest/);
    await w.press('[data-strip="new"]'); await w.type('#ws-wish', WANT); await w.press('[data-strip="set-up"]'); await w.type('#ws-purpose', 'My own step.'); answer({ ...made, name: 'Second digest' }); await w.settle();
    assert.equal(w.$('#ws-purpose').value || w.$('#ws-purpose').textContent, 'My own step.'); assert.equal(w.$('#ws-wish'), null);
    assert.match(w.foot(), /“Second digest” is set up\. It waits in Work as an unsaved workflow\./);
    // a saved workflow, a second step or a draft never shows the question
    await w.open(); assert.equal(w.$('#ws-wish'), null);
  },
  // F1, F3, F5, F6 of the review: one call at a time, no sentence lost, and its answer is said where the person is
  async 'setting up from words asks once, and clears only the sentence it sent'() {
    const { w, ask, asked, key, box, begin } = await wishes();
    await begin(); await w.type('#ws-wish', ONE); await ask();
    await begin(); assert.ok(key().disabled, 'a second page cannot ask again'); assert.equal(key().textContent, 'Setting it up…');
    await w.type('#ws-wish', TWO); assert.ok(key().disabled, 'nor with other words'); assert.deepEqual(asked(), [ONE]);
    await w.answer(MADE);
    assert.equal(box(), TWO, 'only the sentence that was sent is cleared'); assert.ok(!key().disabled); assert.equal(key().textContent, 'Set it up for me');
    assert.match(w.foot(), /“AI digest” is set up\. It waits in Work as an unsaved workflow\./, 'said where the person is');
  },
  async 'Undo of a set-up never replaces a sentence written since'() {
    const { w, ask, box, begin } = await wishes();
    await begin(); await w.type('#ws-wish', ONE); await ask(); await w.answer(MADE); assert.equal(w.$('#ws-name').value, 'AI digest');
    await begin(); await w.type('#ws-wish', TWO); w.win.openHome(); await w.settle(); await w.press('[data-resume]');
    await w.press('[data-strip="undo-set-up"]'); assert.equal(box(), TWO);
  },
  async 'a set-up that failed says why and what it cost, where the person is'() {
    const failed = { __status: 502, ok: false, error: 'the reply was not a line', usd: .0013, model: 'pretend-1' }, SAYS = /Couldn’t set it up: the reply was not a line\. The call cost \$0\.0013\. Try again, or write the steps yourself\./;
    const { w, ask, box, begin } = await wishes(), go = async () => { await begin(); if (!box()) await w.type('#ws-wish', ONE); await ask(); };
    await go(); await w.answer(failed); assert.match(w.$('.ws-wish').textContent, SAYS, 'on its own page'); assert.equal(box(), ONE);
    await go(); w.win.openHome(); await w.settle(); await w.answer(failed); assert.match(w.alert(), SAYS, 'in the list');
    await go(); await w.open(); await w.answer(failed); assert.match(w.text(), SAYS, 'on another workflow');
    await go(); w.close(); await w.answer(failed); assert.match(w.notes.join(' '), SAYS, 'with Work closed');
    await go(); w.close(); await w.answer(MADE); assert.match(w.notes.join(' '), /“AI digest” is set up\. It waits in Work/);
  },
  async 'a set-up whose answer got lost says that it may have been paid for'() {
    const w = await start(); w.reply = url => url.endsWith('/api/routing/line-draft') ? Promise.reject(new Error('connection reset')) : null;
    w.win.openHome(); await w.settle(); await w.press('[data-strip="new"]'); await w.settle(); await w.type('#ws-wish', ONE); await w.press('[data-strip="set-up"]'); await w.settle();
    assert.match(w.$('.ws-wish').textContent, /Couldn’t set it up: no answer came from the station\. The call may have been paid for already, and another try can cost again\. Try again, or write the steps yourself\./);
    assert.equal(w.$('#ws-wish').value || w.$('#ws-wish').textContent, ONE);
  },
  async 'a set-up that ends while the list shows another room is said'() {
    const { w, ask, begin } = await wishes(), notes = () => w.notes.filter(n => /“AI digest” is set up/.test(n)).length, go = async room => { await begin(); await w.type('#ws-wish', ONE); await ask(); w.pickedRoom = room; w.win.openHome(); await w.settle(); await w.answer(MADE); };
    const home = w.pickedRoom, other = w.ctx.RoomScope.rooms().map(r => r.id).find(id => id !== home);
    await go(home); assert.match(w.$('.ws-list').textContent, /AI digest/); assert.equal(notes(), 0, 'the list shows it by itself');
    await go(other); assert.doesNotMatch(w.text(), /AI digest/, 'it is not in this room'); assert.equal(notes(), 1, 'so it is said');
  },
  async 'a page that ran never says again that nothing has run'() {
    const { w, ask, begin } = await wishes(), runs = [];
    await begin(); await w.type('#ws-wish', ONE); await ask(); await w.answer({ ...MADE, job: '' }); assert.match(w.foot(), /Nothing has run\./);
    w.reply = url => url.endsWith('/api/routing/sample') ? new Promise(go => runs.push(go)) : null;
    await w.press('[data-strip="run"]'); assert.equal(runs.length, 1); runs[0]({ __status: 409, ok: false, error: '' }); await w.settle();
    assert.ok(!w.$('[data-strip="undo-set-up"]'), 'no Undo of the set-up'); assert.doesNotMatch(w.text(), /Nothing has run/);
  },
  // F8: on the offline station a workflow with a review opened "How should it repeat?" with only a way back
  async 'Repeat stands only where it leads somewhere'() {
    const w = await start({ globals: { Topbar: { sampleStation: () => true } } }); w.key = w.shelf('build_test', ['orion', 'luna']); await w.open();
    assert.ok(w.$('#ws-name'), w.text().slice(0, 200)); assert.ok(!w.$('[data-strip="repeat"]'), 'no key to an empty page');
    const real = await start(); real.key = real.shelf('build_test', ['orion', 'luna']); await real.open();
    await real.press('[data-strip="repeat"]'); assert.ok(real.$('.ws-choices').querySelectorAll('button').length > 0);
  },
  // 0.16.0's new-workflow page showed the ready-made workflows; 0.17.0's Templates had two examples and the task library
  async 'Templates has the ready-made workflows this page can draw, filled in without a model, and the road to the rest'() {
    const w = await start(), B = w.ctx.Build, went = []; let open = false;
    B.lineWords = () => ({ plain: { research_line: 'Research + write' }, purpose: { research_line: 'one agent digs up sources, the next writes the answer' } });
    // Build as it stands when it was left with its library folded away, on another tab, on MACHINES
    B.open = () => { open = true; went.push('open'); }; B.isOpen = () => open;
    const doc = w.ctx.document, find = doc.querySelector, all = doc.querySelectorAll, key = n => ({ click: () => went.push(n), scrollIntoView: () => went.push('seen') });
    doc.querySelector = q => !q.startsWith('.refit-overlay ') ? find.call(doc, q) : open ? key(q.slice(15)) : null;
    doc.querySelectorAll = q => q.startsWith('.refit-overlay ') ? open ? [key('')] : [] : all.call(doc, q);
    const begin = async () => { w.win.openHome(); await w.settle(); await w.press('[data-strip="new"]'); await w.settle(); }, value = q => w.$(q).value || w.$(q).textContent;
    await begin(); await w.press('[data-strip="templates"]');
    const rows = w.$('.ws-choices').querySelectorAll('button'), ids = rows.map(b => b.dataset.strip);
    assert.deepEqual(ids.filter(i => i.startsWith('ready:')).sort(), ['ready:assembly_line', 'ready:front_desk', 'ready:research_line'], 'no loop, no side branch, no limit this page would drop');
    assert.ok(ids.indexOf('more-ready') > ids.lastIndexOf('ready:assembly_line') && ids.includes('recipes'), 'the rest of the menu is still there');
    const row = w.$('[data-strip="ready:research_line"]');
    assert.equal(row.textContent, 'Research + write2 steps'); assert.equal(row.title || row.getAttribute('title'), 'One agent digs up sources, the next writes the answer.');
    assert.match(w.$('[data-strip="ready:front_desk"]').textContent, /1 step$/);
    // one press fills the page: nobody is asked, nothing runs, nothing is saved
    const before = w.posts.length; await w.press('[data-strip="ready:research_line"]'); await w.settle();
    assert.equal(w.posts.length, before); assert.equal(w.$('#ws-wish'), null);
    assert.match(value('#ws-purpose'), /^Find credible, recent sources/); assert.match(w.foot(), /✓ “Research \+ write” is filled in\. Nothing has run\./);
    await w.press('.ws-tile[data-pos="1"]'); assert.match(value('#ws-purpose'), /^Write up what you receive/); assert.equal(w.$('.ws-tile[data-pos="2"]'), null);
    // and one press gives the empty page back, with its menu
    await w.press('[data-strip="undo-set-up"]'); assert.equal(w.$('.ws-tile[data-pos="1"]'), null); assert.equal(value('#ws-purpose'), ''); assert.equal(w.$('#ws-name').value, '');
    await w.press('[data-strip="templates"]'); await w.press('[data-strip="more-ready"]');
    assert.deepEqual(went, ['open', '#refit-kit-toggle', '[data-build-group="workflow"]', '[data-conv-section="lines"]', 'seen'], 'the library stands open on its lines');
    for (const k of ['conv-section', 'build-group']) assert.match(BUILD, new RegExp('dataset\\.' + k.replace(/-(.)/, (_, c) => c.toUpperCase()) + ' = id'), 'Build still has the key ' + k);
    assert.match(BUILD, /refit-kit-toggle/); assert.match(BUILD, /'refit-linetile/); open = false;
    // a page that is already begun stays in Work, and + New workflow always offers the menu again
    await begin(); await w.type('#ws-purpose', 'My own step.'); await begin(); await w.press('[data-strip="templates"]'); await w.press('[data-strip="ready:front_desk"]'); await w.settle();
    assert.match(value('#ws-purpose'), /^Do what the task asks/); w.win.openHome(); await w.settle(); assert.match(w.$('.ws-list').textContent, /My own step/);
  },
  // the hint of "+ Add step" said "Add step" and lay over the key beside it
  async 'a hover hint never repeats a name or a label that can be read'() {
    const w = await start(); await w.open(); const hover = (q, wide) => {
      const el = w.$(q), text = el.querySelector('b') || el.querySelector('span') || el;
      Object.assign(text, wide); w.$('.ws-strip').onpointerover({ target: el }); return el.getAttribute('title') || '';
    };
    const seen = { offsetWidth: 60, clientWidth: 60, scrollWidth: 60 }, cut = { ...seen, scrollWidth: 90 }, hidden = { offsetWidth: 0, clientWidth: 0, scrollWidth: 0 };
    assert.doesNotMatch(w.$('.ws-strip').innerHTML || '', /title="Add step"/);
    assert.equal(hover('[data-strip="add"]', seen), ''); assert.equal(hover('[data-strip="add"]', hidden), 'Add step', 'narrow, the key is a bare +'); assert.equal(hover('[data-strip="add"]', seen), '');
    assert.equal(hover('#ws-name', seen), ''); assert.equal(hover('#ws-name', cut), w.$('#ws-name').value);
  },
  // W22: the press on the floor kept the keyboard, so Escape did nothing until the window was clicked
  async 'another machine pressed on the floor hands the keyboard back to the open window'() {
    const w = await start({ kind: 'place' }), other = w.save('Other', TASKS); w.win.openHome(); await w.settle();
    for (const door of ['openOutbox', 'openInbox']) {
      const l = w.line(w.key); w.doc.activeElement = null;
      if (door === 'openOutbox') w.win.openOutbox(l.outbox); else w.win.openInbox({ propId: l.intakeId, onMachine: true });
      await w.settle();
      const at = w.doc.activeElement; assert.ok(at && at.closest('.wfw-win'), door + ' left the keyboard on the floor');
    }
    assert.ok(w.$('.ws-strip') && other);
  }
};
(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + (e.stack || e).split('\n').slice(0, 4).join('\n')); }
  }
  console.log(bad ? bad + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-page-words (' + Object.keys(tests).length + ')');
  process.exit(bad ? 1 : 0);
})();
