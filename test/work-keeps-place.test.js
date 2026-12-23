'use strict';
/* test/work-keeps-place.test.js: a refresh leaves the reader where they were (2026-12-21, review E7).

   While a job runs, Work reads the jobs every 2.5 seconds and draws its page again. A long Output scrolls inside its own box, and
   only the window's own scroll was kept: each refresh threw the reader back to the first line and took the keyboard out of the box.

   This opens the real window with the real Work view (test/helpers/work-window.js) and the reply renderer from chat.js, and runs
   the window's own timers. */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const workWindow = require('./helpers/work-window');

/* ---- replies are drawn by the shipped renderer, pictures included ---- */
const chat = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'chat.js'), 'utf8').replace(/\r\n/g, '\n');
const take = name => new RegExp('(  function ' + name + '\\([\\s\\S]*?\\n  \\})').exec(chat)[1];
function reader(w, loads) {
  const refs = (agent, message) => ({ wire() {}, image: file => { loads.push(message + '|' + file); return Promise.resolve('blob:' + message + '|' + file); } });
  const parts = ['escapeHtml', 'linkify', 'mdInline', 'hostOf', 'linkHostNote', 'appFileRef', 'fileRefLink', 'fileRefImage', 'reportInline', 'renderFence', 'renderMarkdown', 'hydrateFileRefs', 'renderProse'];
  // eslint-disable-next-line no-new-func
  const renderProse = new Function('U', 'document', 'workspaceFileRefs', [/  const REL_PATH = [^\n]*;/, /  const MD_MARKERS = [^;]+;/].map(re => re.exec(chat)[0]).concat(parts.map(take)).join('\n') + '\nreturn renderProse;')(require('../frontend/js/util.js'), w.doc, refs);
  return { renderProse, workspaceFileRefs: refs };
}

const LONG = 'One finding after another. '.repeat(20);
const REPORT = '## Findings\n\n![chart](chart.png)\n\n' + LONG;
const TASKS = [{ aid: 'orion', text: 'Read the inbox. ' + LONG }, { aid: 'luna', text: 'Write the summary.' }];
const picker = { html: o => '<input id="' + o.inputId + '"><p>' + LONG + '</p>', mount: () => ({ set() {} }) };

async function station() {
  const timers = [], loads = [];
  let ahead = 0;
  const Clock = class extends Date { static now() { return super.now() + ahead; } };
  const w = workWindow({ globals: { SchedPicker: picker, Date: Clock, setInterval: (f, ms) => timers.push({ f, ms }), clearInterval: id => { if (timers[id - 1]) timers[id - 1].f = null; } } });
  w.ctx.Chat = reader(w, loads);
  const rows = [];
  w.reply = url => url.includes('/api/runs') ? { ok: true, runs: rows.filter(r => url.includes('runId=' + r.runId)) } : null;
  const key = w.save('Weekly triage', TASKS), other = w.save('Night report', [{ aid: 'sage', text: 'Report the night.' }]);
  const at = Date.now();
  Object.assign(w, {
    key, other, loads,
    // one finished attempt of a step, as the station records it
    did(job, runId, i, said, line = key) {
      const s = w.line(line).steps[i], run = { runId, agentId: s.agentId, dockId: s.id, state: 'done', reason: 'done', at: at - 9000, endedAt: at - 4000 };
      w.said[runId] = said;
      rows.push({ ...run, streamId: job, lineId: line, outcome: 'done' });
      return run;
    },
    job(id, line, more) { w.jobs.set(id, { id, line, name: w.line(line).name, text: 'Go', inputStatus: 'full', status: 'running', startedAt: at - 9000, streamId: id, runs: [], ...more }); },
    async refresh() {
      assert.ok(timers.some(t => t.f && t.ms === 2500), 'the window follows the running job');
      w.doc.revealed = null; ahead += 2500;
      for (const t of timers) t.f?.();
      await w.settle();
    },
    async open(line = key) { w.pickedRoom = null; w.win.openHome(); await w.settle(); await w.press('[data-route="' + line + '"]'); },
    async output(i) { await w.press('[data-pos="' + i + '"]'); if (!w.$('#ws-output')) await w.press('[data-strip="step"]'); }
  });
  return w;
}
const box = w => w.$('#ws-output');

// step 1 has answered, step 2 is at work
async function running(said = REPORT) {
  const w = await station();
  w.job('job1', w.key, { runs: [{ runId: 'run1', agentId: 'luna', dockId: w.line(w.key).steps[1].id, state: 'running' }, w.did('job1', 'run0', 0, said)] });
  await w.open();
  await w.output(0);
  assert.match(box(w).textContent, /One finding after another/, 'the reply of step 1 is on screen');
  return w;
}

const tests = {
  async 'a long Output stays where it is while the run refreshes it'() {
    const w = await running();
    box(w).scrollTop = 240; box(w).focus();
    w.$('.ws-page').scrollTop = 35; w.$('.ws-studio').scrollTop = 12;
    for (let i = 0; i < 3; i++) {
      const was = box(w);
      await w.refresh();
      assert.notEqual(box(w), was, 'the page was drawn again');
      assert.deepEqual([box(w), w.$('.ws-page'), w.$('.ws-studio')].map(n => n.scrollTop), [240, 35, 12], 'Output, page and window view');
      assert.equal(w.doc.activeElement, box(w), 'the arrow keys still move the Output');
      assert.equal(w.doc.revealed, null, 'and the browser is not asked to scroll anything');
    }
    // the run ends while they read
    w.job('job1', w.key, { status: 'delivered', output: 'The summary.', runs: [w.did('job1', 'run1', 1, 'The summary.'), w.jobs.get('job1').runs[1]] });
    await w.refresh();
    assert.match(w.$('[data-pos="1"]').textContent, /✓/, 'the run is over');
    assert.match(box(w).textContent, /One finding after another/, 'and step 1 is still open');
    assert.equal(box(w).scrollTop, 240, 'at the line they were reading');
  },
  async 'pictures stay loaded, so the text below them does not move'() {
    const w = await running();
    await w.refresh();   // (the first drawing after the files are known)
    const img = w.$('#ws-output img'), loads = w.loads.length;
    assert.ok(img && img.src, 'the chart is on screen');
    await w.refresh(); await w.refresh();
    assert.equal(w.$('#ws-output img'), img, 'it is the same picture');
    assert.equal(w.loads.length, loads, 'and nothing was read again');
  },
  async 'a refused press shows why, at the top of the page'() {
    const w = await station(), said = () => w.$('[role="alert"]')?.textContent || '';
    await w.open();
    await w.press('[data-strip="inbox"]');
    await w.type('#ws-run-input', LONG);
    assert.ok(w.st.removeProp(w.st.homeWorkstation('orion').id).ok);
    w.win.refresh(); await w.settle();
    // the same refusal twice: the second press is answered as clearly as the first
    for (const press of ['first', 'second']) {
      w.$('.ws-studio').scrollTop = 120; w.$('.ws-page').scrollTop = 30;
      await w.press('[data-strip="start-run"]');
      assert.match(said(), /ORION/, press);
      assert.deepEqual([w.$('.ws-studio').scrollTop, w.$('.ws-page').scrollTop], [0, 30], press + ' press: the reason is on screen');
      w.$('.ws-studio').scrollTop = 120;
      w.win.refresh(); await w.settle();
      assert.match(said(), /ORION/);
      assert.equal(w.$('.ws-studio').scrollTop, 120, 'and a refresh leaves the reader alone');
    }
  },
  async 'another reply starts at its top'() {
    const w = await running();
    const first = w.jobs.get('job1').runs[1];
    // the same step ran twice and said the same words, but it drew another chart
    w.job('job1', w.key, { runs: [w.jobs.get('job1').runs[0], w.did('job1', 'run9', 0, REPORT), first] });
    await w.refresh(); await w.refresh();
    const n = w.$('#ws-attempt');
    assert.ok(n, 'two attempts are offered');
    box(w).scrollTop = 240; box(w).focus(); w.$('details .ws-value').scrollTop = 20;
    const newest = w.$('#ws-output img').src;
    n.value = 'run0'; n.onchange ? n.onchange({ target: n }) : n.oninput({ target: n });
    await w.settle();
    assert.equal(box(w).scrollTop, 0, 'the older attempt');
    assert.equal(w.$('details .ws-value').scrollTop, 0, 'and what it received');
    assert.ok(w.$('#ws-output img').src !== newest, 'with its own chart');
    box(w).scrollTop = 240;
    await w.output(1);
    assert.equal(box(w).scrollTop, 0, 'the next step');
    await w.output(0);
    assert.equal(box(w).scrollTop, 0, 'and step 1 again');
  },
  async 'another page starts at its top'() {
    const w = await station(), scroll = sel => { w.$(sel).scrollTop = 25; assert.equal(w.$(sel).scrollTop, 25, sel); };
    w.job('job1', w.key, { status: 'delivered', output: LONG, runs: [w.did('job1', 'run1', 1, LONG), w.did('job1', 'run0', 0, LONG)] });
    w.job('job0', w.key, { status: 'delivered', output: LONG, startedAt: 1, runs: [w.did('job0', 'old1', 1, LONG)] });
    await w.open();
    await w.output(0);
    scroll('.ws-page');
    await w.press('[data-strip="instructions"]');
    assert.equal(w.$('.ws-page').scrollTop, 0, 'the other tab');
    const [one, two] = ['Digest', 'Agenda'].map(name => w.place(name, [{ aid: 'vega', text: LONG }, { aid: 'luna', text: LONG }]));
    const bay = (key, i) => w.win.openMachine(w.line(key).steps[i].id);
    bay(one, 0); await w.settle();
    assert.equal(w.S.line, one);
    scroll('.ws-page');
    bay(one, 1); await w.settle();
    assert.equal(w.$('.ws-page').scrollTop, 0, 'the next step');
    scroll('.ws-page');
    bay(two, 1); await w.settle();
    assert.equal(w.S.line, two);
    assert.equal(w.$('.ws-page').scrollTop, 0, 'another workflow, opened from the floor');
    await w.press('[data-strip="home"]');
    scroll('.ws-list');
    w.pickedRoom = w.room; w.win.roomChanged(); await w.settle();
    assert.equal(w.$('.ws-list').scrollTop, 0, 'the list of another room');
    await w.win.openJob('job1'); await w.settle();
    scroll('.wfw-out');
    await w.win.openJob('job0'); await w.settle();
    assert.equal(w.S.job.id, 'job0');
    assert.equal(w.$('.wfw-out').scrollTop, 0, 'another job, with the same words');
    scroll('.wfw-out');
    w.jobs.get('job0').output = 'Approved. ' + LONG;
    await w.win.openJob('job0'); await w.settle();
    assert.equal(w.$('.wfw-out').scrollTop, 0, 'and the same job with a new result');
  },
  async 'a new result starts at its top'() {
    const w = await station();
    w.job('job1', w.key, { status: 'delivered', output: LONG, runs: [w.did('job1', 'run1', 1, LONG), w.did('job1', 'run0', 0, 'Read.')] });
    w.job('job2', w.other);
    await w.open();
    await w.press('[data-strip="final"]');
    box(w).scrollTop = 200;
    await w.refresh();
    assert.equal(box(w).scrollTop, 200, 'the result of the last run stays put');
    await w.press('[data-strip="expand"]');
    assert.equal(box(w).scrollTop, 0, 'Open starts at the top');
    box(w).scrollTop = 150;
    await w.refresh();
    assert.equal(box(w).scrollTop, 150, 'and stays put too');
  }
};

// every other box of the window that scrolls on its own, while some other workflow runs
const BOXES = {
  'View received data': [async w => { await w.output(0); }, 'details .ws-value', w => { w.said.run0 = 'Read.'; }],
  'the instructions': [async w => { await w.press('[data-pos="0"]'); if (!w.$('#ws-purpose')) await w.press('[data-strip="instructions"]'); }, '#ws-purpose'],
  'the Inbox': [async w => { await w.press('[data-strip="inbox"]'); await w.type('#ws-run-input', LONG); w.$('#ws-run-input').textContent = LONG; w.doc.activeElement = null; }, '#ws-run-input'],
  'the schedule': [async w => { await w.press('[data-strip="repeat"]'); await w.press('[data-strip="time"]'); }, '.ws-timer'],
  'more options': [async w => { await w.press('[data-strip="options"]'); }, '.ws-options'],
  'the list of workflows': [async w => { await w.press('[data-strip="home"]'); }, '.ws-list'],
  'a job’s own page': [async w => { await w.win.openJob('job1'); }, '.wfw-out']
};
for (const [name, [go, sel]] of Object.entries(BOXES)) tests[name + ' stays where it is'] = async () => {
  const w = await station();
  w.job('job1', w.key, { status: 'delivered', output: REPORT, runs: [w.did('job1', 'run1', 1, REPORT), w.did('job1', 'run0', 0, 'Read.')] });
  w.job('job2', w.other);
  await w.open();
  await go(w); await w.settle();
  assert.ok(w.$(sel), sel + ' is on screen: ' + w.text().slice(0, 200));
  await w.refresh();
  const n = w.$(sel); n.scrollTop = 25;
  assert.equal(n.scrollTop, 25, 'there is enough in it to scroll');
  await w.refresh(); await w.refresh();
  assert.notEqual(w.$(sel), n, 'the page was drawn again');
  assert.equal(w.$(sel).scrollTop, 25);
};

// The crew list changed (stationui.js setRoster): the names on the page follow it, but nobody loses a field they are typing in
tests['a renamed agent has its new name in an open window'] = async () => {
  const w = await station(), later = [], soon = w.ctx.setTimeout, crew = w.ctx.StationUI.h.present;
  w.ctx.setTimeout = (f, ms, ...a) => ms > 50 ? later.push(f) : soon(f, ms, ...a);
  await w.open();
  assert.match(w.text(), /ORION/);
  const { readFrontendFile } = require('./helpers/frontend-source'), { fnBody } = require('./_fnbody');
  const bar = { present: crew, sel: 0, open: { workflows: w.$('.ws-strip').closest('.term') }, crewRender() {}, repaintPermAgents: null, WorkflowsWindow: w.win };
  require('node:vm').runInNewContext(fnBody(readFrontendFile('frontend/app/stationui.js'), 'function setRoster(agents)'), bar);
  const rename = name => { crew.find(a => a.id === 'orion').name = name; bar.setRoster(crew); return w.settle(); };   // app.js setAgentName renames the record itself
  await rename('SCRIBE');
  assert.match(w.text(), /SCRIBE/); assert.doesNotMatch(w.text(), /ORION/);
  const drawn = w.$('.ws-strip');
  bar.setRoster(crew); await w.settle();
  assert.equal(w.$('.ws-strip'), drawn, 'a crew list with the same names draws nothing');
  await w.press('[data-strip="instructions"]');
  await w.type('#ws-purpose', 'Read it twice.');
  const field = w.$('#ws-purpose');
  await rename('ATLAS');
  assert.equal(w.$('#ws-purpose'), field, 'the field being typed in is not drawn again');
  for (const look of later.splice(0)) look();
  await w.settle();
  assert.equal(w.$('#ws-purpose'), field, '…nor when the window looks again');
  field.blur();
  assert.equal(later.length, 1, 'it looks again until nobody types');
  later.shift()(); await w.settle();
  assert.match(w.text(), /ATLAS/);
  assert.equal(w.$('#ws-purpose').value, 'Read it twice.', 'and the words typed are still there');
};
// (12-23) a run the station never took: the page said "Waiting for the first reply…" for as long as it was open
tests['a run that never began is not waited for'] = async () => {
  const send = async (reply, away) => {
    const w = workWindow(); w.pickedRoom = null; w.reply = url => url.includes('/api/routing/sample') ? reply : null;
    w.win.openHome(); await w.settle(); await w.press('+ New workflow'); await w.type('#ws-purpose', 'Write a report.');
    await w.press('▶ Run once');
    if (away) assert.match(w.text(), /Waiting for the first reply/, 'it is on its way');
    for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 30)); await w.settle(); }
    return w.text();
  };
  for (const status of [503, 409]) {
    const text = await send({ __status: status, error: 'Busy.' });
    assert.doesNotMatch(text, /Waiting for the first reply/, 'HTTP ' + status);
    assert.match(text, /Busy\./, 'the reason stays');
  }
  assert.match(await send(new Promise(() => {}), true), /Waiting for the first reply/, 'one that is on its way still is');
};

(async () => {
  let bad = 0;
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); } catch (e) { bad++; console.error('FAIL: ' + name + '\n  ' + String(e.message).split('\n').slice(0, 6).join('\n  ') + (process.env.STACK ? '\n' + e.stack : '')); }
  }
  console.log(bad ? bad + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-keeps-place (' + Object.keys(tests).length + ')');
  process.exit(bad ? 1 : 0);
})();
