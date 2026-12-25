'use strict';
/* node test/settings-asks-again.test.js — a SETTINGS page that got no answer asks again by itself (12-24, st-system-7 and 13).

   USAGE and RUNTIME LIMITS read the station once: a read that failed left "spend unavailable" on the page until all of
   SETTINGS was closed. They now keep asking the way AUTONOMY does (AutonomyStore.keepReading), and a limit being typed stays
   in its field when the answer comes. The provider cards do the same while their status is only a remembered one. The real
   functions run here; the clock is the test's own. */
const vm = require('node:vm');
const A = require('./_assert.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { functionSourceIn } = require('./helpers/source.js');
const { AutonomyStore } = require('../frontend/app/autonomystore.js');
const { money } = require('../frontend/js/util.js');
const ui = readFrontendFile('frontend/app/stationui.js');
const settle = () => new Promise(r => setImmediate(() => setImmediate(r)));

(async () => {
  // keepReading's own second hand
  const realEvery = global.setInterval, ticks = [];
  global.setInterval = fn => { ticks.push(fn); return ticks.length; };
  const seconds = async n => { for (let i = 0; i < n; i++) { ticks.forEach(t => t()); await settle(); } };
  const nodeMap = () => { const nodes = new Map(); return id => { if (!nodes.has(id)) nodes.set(id, { value: '', innerHTML: '', textContent: '', style: {}, dataset: {}, on: {}, isConnected: true,
    getClientRects: () => [1], classList: { toggle() {}, contains: () => false }, addEventListener(t, f) { this.on[t] = f; }, querySelector: () => null, appendChild() {} }); return nodes.get(id); }; };
  try {
    {
      const node = nodeMap(), caps = { perRun: 1, perAgent: 2, perDay: 3, global: 4 };
      const status = { caps, saved: caps, envDefaults: caps, spentToday: 0.5, lifetime: 1, runs: 2, accounting: { complete: true, durable: true } };
      let down = true, reads = 0;
      const code = ui.slice(ui.indexOf('  const BG_KEYS ='), ui.indexOf('  // MODELS panel'));
      vm.runInNewContext(code + ';wireBudget(body)', { AutonomyStore, U: { money, bus: { on() {}, off() {} } }, body: { querySelector: node }, fmtUsd: n => '$' + n, esc: String, sfx() {}, document: {},
        Harness: { api: { get: async () => { reads++; if (down) throw new Error('offline'); return status; }, post: async () => ({ ok: true, j: status }) } } });
      await settle();
      A.ok(/did not answer/.test(node('#budget-spend').textContent) && node('#bg-save').disabled, 'USAGE without an answer says so, and SAVE is locked');
      node('#bg-perRun').value = '7'; node('#bg-perRun').on.input();
      down = false; await seconds(4);
      A.eq(reads, 2, 'it asks again after a few seconds');
      A.ok(/\$0\.5/.test(node('#budget-spend').innerHTML) && node('#bg-save').disabled === false, 'and shows the spend by itself');
      A.eq([node('#bg-perRun').value, node('#bg-perDay').value], ['7', '3'], 'the limit being typed stays in its field, the others are filled in');
      A.ok(/not saved/.test(node('#bg-src-perRun').textContent), 'and still says it is not saved');
      await seconds(8); A.eq(reads, 2, 'with its answer it stops asking');
    }
    {
      const node = nodeMap(), form = node('#adv-form'); let down = true;
      const ctx = { AutonomyStore, esc: String, sfx() {}, body: { querySelector: node }, Harness: { api: { get: async () => { if (down) throw new Error('offline');
        return { fields: { maxIters: { effective: 0, default: 0, saved: null } }, definitions: [{ key: 'maxIters', label: 'MAX ITERATIONS', min: 0, max: 200, step: 1, unit: 'count', hint: '', applies: 'restart' }] }; } } } };
      vm.runInNewContext(functionSourceIn(ui, 'wireAdvanced') + ';wireAdvanced(body)', ctx);
      await settle();
      A.ok(/did not answer/.test(form.innerHTML), 'RUNTIME LIMITS without an answer says so');
      down = false; await seconds(4);
      A.ok(/MAX ITERATIONS/.test(form.innerHTML), 'and comes by itself');
    }
    // the provider cards: asked again while the page is open and only a remembered status is known
    const line = /AutonomyStore\.keepReading\(host\.querySelector\('\.prov-list'\)[^\n]*/.exec(ui);
    A.ok(line, 'the provider cards ask again');
    if (line) {
      let cached = true, reads = 0, drawn = 0; const pane = nodeMap()('pane');
      vm.runInNewContext(line[0], { AutonomyStore, host: { querySelector: () => ({ closest: () => pane }) }, scheduleSettingsRepaint: () => { drawn++; },
        Harness: { readiness: () => ({ cached }), refreshProviderReadiness: async () => { reads++; if (reads > 2) cached = false; } } });
      await settle(); await seconds(12);
      A.eq([reads, drawn], [3, 1], 'until the station answered, and the cards are drawn once with the answer');
    }
    A.ok(!/CACHED STATION STATUS/.test(ui), 'no card speaks of a cached status');
  } finally { global.setInterval = realEvery; }
  A.report('settings-asks-again.test');
})().catch(e => { console.error(e); process.exit(1); });
