'use strict';
/* node test/work-run-again.test.js: a run that did not deliver can go out again, and its request is never lost (0.17.0 release hold,
   W1 to W3, 12-24).

   0.16.0 had SEND IT AGAIN on every ended job and sent a typed job with Ctrl+Enter. The new Work page read the empty reply once more
   under the name Retry, opened an empty Inbox after a failed run, and Ctrl+Enter did nothing. Real window, real Work view, real
   station (test/helpers/work-window.js); the model is a reply this test holds back. */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');

const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
const ASK = 'Notes about the harbor. Please make a brief.';
const ENDS = {
  problem: { status: 'problem', error: 'ORION failed: HTTP 503', runs: ['error'] },
  failed: { status: 'failed', error: 'ORION failed: HTTP 503', runs: [] },
  stopped: { status: 'stopped', error: 'you stopped this job', runs: ['cancelled'] },
  interrupted: { status: 'interrupted', error: 'the station stopped while this job was out', runs: [] }
};
async function start({ kind = 'save', mode, tasks = TASKS } = {}) {
  const w = workWindow({ globals: { Pipeline: Object.assign({}, require('../frontend/app/pipeline.js')) } });
  w.pickedRoom = null; w.failRead = false; w.reads = 0;
  w.key = kind === 'place' ? w.place('Weekly digest', tasks) : w.save('Weekly digest', tasks, mode);
  w.waiting = [];
  w.reply = (url, body) => {
    if (url.includes('/api/transcript') || url.includes('/api/runs?')) { w.reads++; if (w.failRead) return { __status: 503 }; }
    return url.endsWith('/api/routing/sample') ? new Promise(done => w.waiting.push({ body, done })) : null;
  };
  w.sent = () => w.posts.filter(p => p.url.endsWith('/api/routing/sample')).map(p => p.body);
  w.job = (id, end, more = {}) => {
    const steps = w.line(w.key).steps, at = Date.now() - 60000 + w.jobs.size * 1000;
    const { runs, ...rest } = typeof end === 'string' ? ENDS[end] : end;
    w.jobs.set(id, { id, line: w.key, name: 'Weekly digest', text: ASK, entry: 'sample', streamId: 's-' + id, startedAt: at, endedAt: at + 900, output: '', usd: 0, notes: [], ...rest,
      runs: runs.map((reason, i) => ({ runId: 'r-' + id + '-' + i, dockId: steps[i].id, agentId: steps[i].agentId, reason, outcome: reason === 'done' ? 'succeeded' : reason === 'cancelled' ? 'stopped' : 'failed' })).reverse(), ...more });
  };
  w.open = async () => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); };
  w.result = async () => { await w.open(); await w.press(w.keys().includes('Last output') ? 'Last output' : 'Output'); };
  w.box = () => w.$('#ws-run-input')?.value;
  w.alert = () => w.$('[role="alert"]')?.textContent || '';
  w.said = {}; w.status = () => w.$('footer [role="status"]')?.textContent || '';
  w.keydown = async (q, more = {}) => {
    const n = w.$(q), ev = { type: 'keydown', key: 'Enter', ctrlKey: false, metaKey: false, shiftKey: false, target: n, held: false, preventDefault() { ev.held = true; }, stopPropagation() {}, ...more };
    n.onkeydown?.(ev); n.dispatchEvent(ev); await w.settle();
    return ev.held;
  };
  return w;
}
// what the station answers when the run is over
async function ends(w, id, end) { w.job(id, end); w.waiting.shift().done({ ok: false, jobId: id }); await w.settle(); }

const tests = {
  async 'Run again sends the same request once, however fast it is pressed'() {
    for (const kind of ['save', 'place']) for (const end of Object.keys(ENDS)) {
      const w = await start({ kind }), what = kind + ', ' + end + ': ';
      w.job('job-1', end);
      await w.result();
      const key = w.$('[data-strip="run-again"]');
      assert.ok(key && key.textContent === 'Run again', what + 'the key is there: ' + w.keys().join(' | '));
      assert.ok(!w.keys().includes('Retry'), what + 'and no key called Retry that runs nothing');
      const click = () => { let go = true; for (let n = key; n && go; n = n.parentNode) n.onclick?.({ target: key, preventDefault() {}, stopPropagation() { go = false; } }); };
      click(); click(); click();
      await w.settle();
      assert.equal(w.sent().length, 1, what + 'three presses, one run');
      assert.deepEqual([w.sent()[0].text, w.sent()[0].retryOf, w.sent()[0].line], [ASK, 'job-1', w.key], what + 'the same request, as a repeat of that job');
      assert.ok(w.keys().includes('Stop') && !w.$('[data-strip="run-again"]'), what + 'the page shows the run: ' + w.keys().join(' | '));
      await ends(w, 'job-2', { status: 'delivered', outcome: 'delivered', output: 'A brief.', runs: ['done', 'done'] });
      assert.match(w.text(), /A brief\./, what + 'and its result');
      assert.ok(!w.$('[data-strip="run-again"]'), what + 'a delivered run has nothing to repeat here');
    }
  },
  async 'words waiting in the Inbox are not touched by it'() {
    const w = await start(); w.job('job-1', 'problem'); await w.open();
    await w.press('Inbox'); await w.type('#ws-run-input', 'Something else.');
    await w.press('[data-pos="0"]'); await w.press('Run again');
    assert.equal(w.sent()[0].text, ASK);
    await ends(w, 'job-2', 'problem');
    await w.press('Inbox');
    assert.equal(w.box(), 'Something else.');
  },
  async 'a refused second run says why and keeps the job and its key'() {
    const w = await start(); w.job('job-1', 'problem'); await w.result();
    await w.press('Run again');
    w.waiting.shift().done({ __status: 409, ok: false, error: 'A sample job is already running.' }); await w.settle();
    assert.match(w.text(), /A sample job is already running\./);
    assert.ok(w.$('[data-strip="run-again"]'), 'still there: ' + w.keys().join(' | '));
  },
  // r6bad-4 (12-24): the station could not record the run and sent nothing; the page called that an unconfirmed run, for ever
  async 'a run the station refused before anything was sent says why and keeps the job and its key'() {
    const w = await start(); w.job('job-1', 'problem'); await w.result();
    await w.press('Run again');
    w.waiting.shift().done({ __status: 503, ok: false, unstarted: true, error: 'StarNet could not save this run, so nothing was sent.' }); await w.settle();
    assert.match(w.text(), /could not save this run, so nothing was sent\./); assert.doesNotMatch(w.text() + w.alert(), /Run unconfirmed/);
    assert.ok(w.$('[data-strip="run-again"]'), 'still there: ' + w.keys().join(' | '));
  },
  async 'a run nobody can confirm is never offered again'() {
    const w = await start(); w.job('job-1', 'problem'); await w.result();
    await w.press('Run again');
    w.waiting.shift().done({ __status: 500, ok: false }); await w.settle();
    assert.match(w.alert(), /Run unconfirmed\. Check the run history before sending again\./);
    assert.ok(!w.$('[data-strip="run-again"]'));
  },
  async 'it is as careful as every other way to run'() {
    const held = await start(); held.job('job-1', { status: 'held', error: 'waiting', runs: ['done'] }); await held.result();
    assert.ok(!held.$('[data-strip="run-again"]'), 'a job that waits for a person');
    for (const [why, more] of [['its own schedule runs it again', { rerun: { state: 'owed' } }], ['handed on by another workflow', { from: { line: 'x', name: 'Other' } }],
      ['only a preview of the request was kept', { inputStatus: 'preview' }], ['a saved checkpoint', { continuation: { phase: 'ended' } }],
      ['the job ran but could not be saved', { status: 'stopped', stop: { code: 'station_fault', why: 'x' }, output: 'A brief.' }]]) {
      const w = await start(); w.job('job-1', 'problem', more);
      if (why === 'the job ran but could not be saved') w.ctx.RunOutcome = Object.assign({}, w.ctx.RunOutcome, { saveInterrupted: j => j.id === 'job-1' });
      await w.result();
      assert.ok(!w.$('[data-strip="run-again"]'), why);
    }
    const w = await start(); w.job('job-1', 'problem'); await w.open();
    await w.press('Instructions'); await w.type('#ws-purpose', 'Summarize the notes in five bullets.');
    await w.press('Last output');
    assert.ok(!w.$('[data-strip="run-again"]'), 'unsaved steps are saved first');
    const asks = await start(); asks.job('job-1', 'problem', { text: TASKS[0].text });
    const row = asks.line(asks.key).route.row;
    assert.ok(asks.ctx.WorkRoutes.change(asks.st, asks.env, { ...row, requireInput: true, routeVersion: JSON.stringify(row) }, 'saved', row.id).ok);
    await asks.result(); await asks.press('Run again');
    assert.equal(asks.sent().length, 0, 'the workflow asks for Inbox text now');
    assert.match(asks.alert(), /Add Inbox text first\./);
  },
  async 'a one-time run goes out as a new one'() {
    const w = await start({ mode: 'once', tasks: [TASKS[0]] });
    w.job('job-1', 'problem', { text: TASKS[0].text });
    w.win.openHome(); await w.settle();
    assert.ok(w.$('[data-route="' + w.key + '"]') || w.$('[data-result="job-1"]'), w.text().slice(0, 300));
    await w.press(w.$('[data-route="' + w.key + '"]') ? '[data-route="' + w.key + '"]' : '[data-result="job-1"]');
    await w.press('Run again');
    assert.equal(w.sent().length, 1);
    assert.equal(w.sent()[0].text, TASKS[0].text);
    assert.ok(w.sent()[0].line !== w.key ? w.sent()[0].retryOf == null : w.sent()[0].retryOf === 'job-1');
  },
  // F2: refused, the page was a draft again without the request, and "Run once" then started a paid run with step 1's instructions
  async 'a one-time run that is refused, or whose answer is lost, keeps its request'() {
    const again = async (text, typed) => {
      const w = await start({ mode: 'once' }); w.job('job-1', 'problem', { text });
      w.win.openHome(); await w.settle(); await w.press(w.$('[data-route="' + w.key + '"]') ? '[data-route="' + w.key + '"]' : '[data-result="job-1"]');
      if (typed) { await w.press('Inbox'); await w.type('#ws-run-input', typed); await w.press('[data-pos="0"]'); }
      await w.press('Run again'); assert.deepEqual([w.sent().length, w.sent()[0].text, w.sent()[0].line === w.key], [1, text, false]);
      return w;
    };
    const answer = async (w, a) => { w.waiting.shift().done(a); await w.settle(); };
    const refused = { __status: 409, ok: false, error: 'The station has no model.' }, lost = { __status: 500, ok: false };
    for (const [how, a, says] of [['refused', refused, /The station has no model\./], ['lost', lost, /Run unconfirmed\. Check the run history before sending again\./]]) {
      const w = await again(ASK); await answer(w, a);
      assert.equal(w.box(), ASK, how + ': the request stands in the Inbox'); assert.match(w.text(), says, how);
      assert.equal(w.sent().length, 1, how + ': nothing goes out by itself');
      await w.press('▶ Run workflow'); assert.deepEqual([w.sent().length, w.sent()[1].text], [2, ASK], how + ': the next run has the same request');
      // the person had left when the answer came: opened again, a run is still asked for with the request in view
      const gone = await again(ASK); gone.win.openHome(); await gone.settle(); await answer(gone, a);
      await gone.press(gone.$('[data-resume]') ? '[data-resume]' : '[data-route]');
      if (!gone.box()) await gone.press(gone.keys().includes('Inbox') ? 'Inbox' : '▶ Run once');
      assert.deepEqual([gone.box(), gone.sent().length], [ASK, 1], how + ', seen later');
      // words typed there are never replaced
      const own = await again(ASK, 'Something else.'); await answer(own, a);
      if (!own.box()) await own.press('Inbox');
      assert.equal(own.box(), 'Something else.', how);
    }
    const plain = await again(TASKS[0].text); await answer(plain, lost);
    assert.match(plain.alert(), /Run unconfirmed\. Check the run history before sending again\./, 'said without an Inbox text too');
  },
  async 'a reply that could not be read says so, and Read again reads it'() {
    const w = await start(); w.job('job-1', { status: 'delivered', outcome: 'delivered', output: 'A brief.', runs: ['done', 'done'] });
    w.failRead = true; await w.open(); await w.press('[data-pos="0"]');
    assert.match(w.text(), /Couldn’t read this step\./);
    const before = w.reads; w.failRead = false;
    const steps = w.line(w.key).steps;
    w.reply = url => url.includes('/api/transcript') ? { ok: true, turns: [{ role: 'assistant', sourceRunId: 'r-job-1-0', agentId: steps[0].agentId, content: 'The notes, in short.' }] } : null;
    await w.press('Read again');
    assert.match(w.text(), /The notes, in short\./);
    assert.ok(before > 0 && !w.keys().includes('Read again') && w.sent().length === 0);
  },
  async 'the request of every ended run can be used again'() {
    for (const kind of ['save', 'place']) for (const end of [...Object.keys(ENDS), 'delivered']) {
      const w = await start({ kind });
      w.job('job-1', end === 'delivered' ? { status: 'delivered', outcome: 'delivered', output: 'A brief.', runs: ['done', 'done'] } : end);
      await w.open(); await w.press('Inbox');
      assert.equal(w.box(), '');
      await w.press('Use last Inbox');
      assert.equal(w.box(), ASK, kind + ', ' + end);
    }
    const w = await start(); w.job('job-1', 'problem', { text: TASKS[0].text }); await w.open(); await w.press('Inbox');
    assert.ok(!w.keys().includes('Use last Inbox'), 'nothing was typed for that run');
  },
  async 'Ctrl+Enter and Cmd+Enter send the Inbox, a held key once, Enter alone never'() {
    for (const mod of ['ctrlKey', 'metaKey']) {
      const w = await start(); await w.open(); await w.press('Inbox'); await w.type('#ws-run-input', ASK);
      assert.equal(await w.keydown('#ws-run-input'), false, 'Enter alone starts a new line');
      await w.keydown('#ws-run-input', { [mod]: true, isComposing: true });
      await w.keydown('#ws-run-input', { [mod]: true, shiftKey: true });
      await w.keydown('#ws-run-input', { [mod]: true, repeat: true });
      assert.equal(w.sent().length, 0, 'not while a word is still being composed, not with Shift, not from a key that is only held');
      const box = w.$('#ws-run-input');
      assert.equal(await w.keydown('#ws-run-input', { [mod]: true }), true);
      for (let i = 0; i < 3; i++) box.onkeydown?.({ type: 'keydown', key: 'Enter', [mod]: true, target: box, preventDefault() {}, stopPropagation() {} });
      await w.settle();
      assert.deepEqual(w.sent().map(b => b.text), [ASK], mod);
    }
    const w = await start(); await w.open(); await w.press('Inbox'); await w.type('#ws-run-input', 'x'.repeat(2100));
    await w.keydown('#ws-run-input', { ctrlKey: true });
    assert.equal(w.sent().length, 0, 'a text the Run key refuses is not sent by the keyboard either');
  }
};
(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + (e.stack || e).split('\n').slice(0, 4).join('\n')); }
  }
  console.log(bad ? bad + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-run-again (' + Object.keys(tests).length + ')');
  process.exit(bad ? 1 : 0);
})();
