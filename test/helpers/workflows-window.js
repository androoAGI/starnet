'use strict';
/* test/helpers/workflows-window.js — the WORKFLOWS window's OWN code in a vm over a real station model, for a test that needs to read what
   the window says about a job record (the way test/line-hold.ui.test.js and test/workflows-window.test.js set it up; only fetch is faked).

     openWindow() -> { WW (the window's module: _resultHTML(line, job), _state, ...), line (the one workflow on its floor),
                       page(job) -> the job page's visible text, tags and entities stripped }                                        */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const P = require('../../frontend/app/pipeline.js');
const WL = require('../../frontend/app/workflowline.js');
const LE = require('../../frontend/app/lineedit.js');
const WM = require('../../frontend/app/worldmodel.js');
const RunOutcome = require('../../frontend/app/runoutcome.js');

function openWindow(o) {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend/app/windows/workflows.js'), 'utf8');
  const st = WM.create(WM.starterDoc());
  const present = (o && o.present) || [{ id: 'nova', name: 'NOVA' }];
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, JSON, Math, Date, Set, Map, encodeURIComponent,
    U: { bus: { on() {} } }, module: { exports: {} }, window: {}, document: { activeElement: null, querySelector: () => null },
    StationUI: { registerWindow() {}, openTerm() {}, h: { present, sfx() {}, notify() {}, navigateWork() {} } },
    App: { station: () => st }, Pipeline: P, WorkflowLine: WL, LineEdit: LE, WorldModel: WM, RunOutcome, LineVerdict: require('../../frontend/app/line-verdict.js'),
    Build: { nagWhy: c => 'nag:' + c, lineSchematic: () => null, machineStill: () => '',
      lineWords: () => ({ plain: { research_line: 'Research + write' }, purpose: { research_line: 'one agent digs up sources, the next writes the answer' } }) },
    World: { syncPlan: () => Promise.resolve({ errors: [] }), bayLive: () => null },
    ReturnStore: { foldRow() { return true; }, pendingRows: () => [] },
    fetch: () => Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true, jobs: [] }) })
  });
  require('./frontend-esc.js').installEsc(ctx);
  vm.runInContext(src, ctx, { filename: 'workflows.js' });
  const WW = ctx.module.exports;
  WW._pick('research_line'); WW._create();
  const line = WW._floor().lines[0];
  const text = h => h.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
  return { WW, line, page: job => text(WW._resultHTML(line, Object.assign({}, job, { line: line.key }))) };
}
module.exports = { openWindow };
