'use strict';
/* node test/work-results-page.test.js: what Results, Files and TO REVIEW say about finished work (0.16.0 against 0.17.0, 2026-12-24). */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const workWindow = require('./helpers/work-window.js');
const app = f => path.join(__dirname, '../frontend/app', f);
globalThis.Friendly = require(app('friendlyerror.js'));
globalThis.StripModel = require(app('stripmodel.js'));
const WorkHome = require(app('workhome.js'));
const LINE = 'wf_' + 'a'.repeat(24), job = more => ({ id: 'job-1', line: LINE, name: 'Weekly brief', status: 'problem', outcome: 'stopped_short', startedAt: 5000, preview: '', ...more });
const page = more => {
  const w = { paints: 0, jobs: [], replies: {}, html: () => w.home.html({ lines: [], crew: [] }) };
  w.home = WorkHome.create({ esc: s => String(s), name: id => id.toUpperCase(), thumb: id => '<img alt="' + id + '">', ago: () => '3d ago', plain: t => t, active: () => true,
    paint: () => { w.paints++; }, jobs: () => w.jobs, jobsError: () => w.jobsBad, getJSON: url => w.replies[url.split('?')[0]] || Promise.resolve({ status: 200, j: { items: [], runs: [] } }), ...more });
  return w;
};
const tests = {
  // W16: four rows "Problem · 3d ago / Weekly brief"
  async 'a run without a result names its agent and its reason in plain words'() {
    const w = page(); await w.home.refresh();
    const said = 'RHEA failed: openrouter http 400 — Provider returned error';
    for (const [more, words, agent] of [
      [{ error: said, stop: { code: 'stage_failed', why: said, agentId: 'rhea' } }, 'RHEA could not finish. The AI provider answered with an error: openrouter http 400 — Provider returned error.', 'RHEA'],
      [{ error: 'The schedule named an agent that is gone.' }, 'The schedule named an agent that is gone.', ''],
      [{ status: 'held', outcome: 'blocked', hold: { why: 'Three reviews without an OK.' } }, 'Three reviews without an OK.', '']]) {
      w.jobs = [job(more)]; const html = w.html();
      assert.ok(html.includes('<span class="wh-excerpt">' + words + '</span>'), html);
      assert.equal(/<small>RHEA · Problem · 3d ago<\/small>/.test(html), !!agent); assert.equal(html.includes('alt="rhea"'), !!agent);
    }
    w.jobs = [job({ status: 'stopped', outcome: 'stopped', error: 'RHEA was stopped', stop: { code: 'stopped', why: 'RHEA was stopped', agentId: 'rhea' } })];
    assert.match(w.html(), /<small>RHEA · Stopped · 3d ago<\/small>/); assert.doesNotMatch(w.html(), /was stopped/);
    w.jobs = [job({ status: 'delivered', outcome: 'delivered', endedAt: 6000, preview: 'The brief.' })];
    assert.match(w.html(), /wh-excerpt">The brief\./);
    // OW11 (12-24): the line under a result showed its raw marks, "- **Menu:** six drinks"
    const was = global.Deliverables; global.Deliverables = require('../frontend/app/deliverables.js');
    try {
      w.jobs = [job({ status: 'delivered', outcome: 'delivered', endedAt: 6000, preview: '- **Menu:** six drinks\n- **Hours:** 9 to 5' })];
      assert.match(w.html(), /wh-excerpt">Menu: six drinks Hours: 9 to 5</);
    } finally { global.Deliverables = was; }
  },
  // W17: a station with 306 results said there had never been a job, until the list came
  async 'Results says it is reading until it has read, and only then that there is nothing'() {
    const EMPTY = /Your results will appear here after your first job\./, READING = /Looking for results…/, w = page();
    let go; const slow = new Promise(r => { go = r; });
    assert.match(w.html(), READING); assert.doesNotMatch(w.html(), EMPTY);
    w.replies['/api/runs'] = slow; const reading = w.home.refresh();
    assert.match(w.html(), READING); go({ status: 200, j: { runs: [] } }); await reading;
    w.jobs = undefined; assert.match(w.html(), READING, 'the job list has not answered yet');
    w.jobs = []; assert.match(w.html(), EMPTY); assert.doesNotMatch(w.html(), READING);
    w.home.reset(); assert.match(w.html(), READING, 'opened again: read again');
    w.replies['/api/runs'] = Promise.resolve({ status: 503, j: {} }); await w.home.refresh();
    assert.match(w.html(), /Couldn’t read recent replies/); assert.doesNotMatch(w.html(), EMPTY);
  },
  // W18: "139 folder access revoked" and no name
  'a folder without access keeps its name in the Files filters'() {
    const css = fs.readFileSync(path.join(__dirname, '../frontend/css/app-windows.css'), 'utf8');
    assert.match(/\.dlv-proj \{[^}]*\}/.exec(css)[0], /flex-wrap: wrap/, 'the note takes a line of its own'); assert.match(css, /\.dlv-proj-rev \{ flex-basis: 100%/);
  },
  // W19: the title of the run was a cut-off machine prompt, so the card was called "Workflow result"
  async 'a review card without a title of its own is called by its workflow'() {
    const { doc } = workWindow(), body = doc.createElement('div'), asked = []; doc.documentElement.append(body);
    const El = Object.getPrototypeOf(body);
    if (!El.appendChild) El.appendChild = function (n) { this.append(n); return n; };
    if (!El.addEventListener) El.addEventListener = () => {};
    const make = doc.createElement; doc.createElement = t => Object.assign(make(t), { style: {} });
    const cut = 'PIPELINE HANDOFF — you are stage 2 of a work line on this station.', ctx = { console, document: doc, window: {}, setTimeout, localStorage: { getItem: () => null, setItem() {} },
      TurnKinds: { classify: t => ({ kind: t.content.startsWith('PIPELINE') ? 'hop' : 'ask' }) },
      StationUI: { registerWindow() {}, h: { esc: s => String(s), sfx() {}, fmtRel: () => 'now', notify() {}, openTerm() {}, present: [], ownLive() {} } },
      ReturnStore: { pendingRows: () => ['a', 'b', 'c', 'd', 'e'].map(id => ({ runId: id, streamId: 's-' + id, agentId: 'orion', title: id === 'b' ? 'Write a poem' : cut })) },
      Harness: { api: { get: async url => {
        if (!url.startsWith('/api/line-jobs')) return {};
        const id = /runId=(\w)/.exec(url)[1]; asked.push(id);
        if (id === 'c') throw Error('down');
        return { jobs: [{ id: 'j', name: id === 'd' ? '' : 'Weekly brief' }] };
      } } } };
    vm.runInNewContext(fs.readFileSync(app('windows/outbox.js'), 'utf8'), ctx); ctx.window.OutboxView.build(body);
    for (let i = 0; i < 20; i++) await null;
    await new Promise(r => setTimeout(r, 10));
    const names = () => body.querySelectorAll('.ob-title b').map(n => n.textContent);
    assert.deepEqual(names(), ['Weekly brief', 'Write a poem', 'Workflow result', 'Workflow result', 'Workflow result']);
    assert.deepEqual(asked, ['a', 'c'], 'only the cards on the screen are looked up');
  }
};
(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) try { await run(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + (e && e.stack || e)); }
  console.log(failed ? failed + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-results-page (' + Object.keys(tests).length + ')');
  process.exitCode = failed ? 1 : 0;
})();
