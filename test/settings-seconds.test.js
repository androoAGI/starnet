'use strict';
/* node test/settings-seconds.test.js — RUNTIME LIMITS counts in seconds, the station in milliseconds (12-25).

   The two times on SETTINGS › APP & BACKUP › RUNTIME LIMITS were shown and typed in milliseconds ("120000"). The page now
   shows and takes seconds and turns them back before it saves; /api/runtime/knobs and the saved file are as they were.
   The real wireAdvanced runs here with the station's real field definitions, on the small DOM of test/helpers/page-dom.js.
   And its answers: work under way is not in the colour of a failure. */
const vm = require('node:vm');
const A = require('./_assert.js');
const { page } = require('./helpers/page-dom.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { functionSourceIn } = require('./helpers/source.js');
const R = require('../sidecar/limits-registry.js');
const ui = readFrontendFile('frontend/app/stationui.js');
const settle = () => new Promise(r => setImmediate(() => setImmediate(r)));

(async () => {
  const saved = { consentTimeoutMs: 120000 }, posts = []; let answer = null;
  const defs = R.definitions('runtime'), base = { consentTimeoutMs: 120000, cronTickMs: 12500 };   // 12500: a value from an environment or an older file
  const status = () => ({ definitions: defs, fields: Object.fromEntries(defs.map(f => [f.key, { effective: saved[f.key] ?? base[f.key] ?? 0, default: base[f.key] ?? 0, saved: saved[f.key] ?? null }])) });
  const doc = page('<div id="body"><div id="adv-form"></div><div id="adv-msg" class="msg"></div></div>').document, body = doc.querySelector('#body');
  vm.runInNewContext(functionSourceIn(ui, 'wireAdvanced') + ';wireAdvanced(body)', { body, esc: String, sfx() {}, AutonomyStore: { keepReading: (el, read) => read(true) },
    Harness: { api: { get: async () => status(), post: (url, payload) => { posts.push(payload); return new Promise(r => { answer = r; }); } } } });
  // a browser keeps the value a field was drawn with; the small DOM is told
  const drawn = async () => { await settle(); doc.querySelectorAll('#adv-form input').forEach(el => { el.defaultValue = el.getAttribute('value'); }); };
  await drawn();
  const field = key => doc.querySelector('#adv-' + key), msg = doc.querySelector('#adv-msg');
  const label = key => doc.querySelector('[for="adv-' + key + '"]').textContent;
  const type = (key, v) => { field(key).value = v; };
  const press = async () => { doc.querySelector('#adv-save').click(); await settle(); };
  const land = async () => { Object.assign(saved, posts[posts.length - 1]); answer({ ok: true, j: Object.assign(status(), { appliesMessage: 'Saved.' }) }); await drawn(); };

  A.eq(field('consentTimeoutMs').value, '120', 'a saved 120000 shows as 120');
  A.ok(/\(SECONDS\)/.test(label('consentTimeoutMs')) && !/\(MS\)/.test(label('consentTimeoutMs')), 'and the field says seconds');
  A.eq(['min', 'max', 'step'].map(a => field('consentTimeoutMs').getAttribute(a)), ['5', '600', '1'], 'so do its limits');
  A.eq(field('cronTickMs').value, '12.5', 'a time between two seconds is shown as it is');
  await press();
  A.eq([posts.length, msg.textContent, msg.className], [0, 'Nothing changed.', 'msg info'], 'SAVE without a change sends nothing');

  type('consentTimeoutMs', '90'); await press();
  A.eq(posts[0], { consentTimeoutMs: 90000 }, '90 goes to the station as 90000, and only the changed field goes');
  A.eq([msg.textContent, msg.className], ['saving…', 'msg info'], 'while it is saved the line is plain');
  await land();
  A.eq([field('consentTimeoutMs').value, msg.className], ['90', 'msg ok'], 'and comes back as 90');
  type('consentTimeoutMs', '120'); await press(); await land();
  A.eq([posts[1], field('consentTimeoutMs').value], [{ consentTimeoutMs: 120000 }, '120'], '120 is saved back as 120000');
  type('cronTickMs', '7.3'); await press();
  A.eq(posts[2], { cronTickMs: 7300 }, 'a part of a second becomes whole milliseconds'); await land();

  type('consentTimeoutMs', '2'); await press();
  A.eq([posts.length, msg.textContent, msg.className], [3, 'CONSENT TIMEOUT: enter 5–600', 'msg'], 'too short is refused in seconds, and that is a failure');
  type('consentTimeoutMs', ''); await press();
  A.eq(posts[3], { consentTimeoutMs: null }, 'an empty field still clears the saved value');
  answer({ ok: false, j: null }); await settle();
  A.eq([msg.textContent, msg.className], ['could not save', 'msg'], 'and a refused save stays red');
  type('maxIters', '40'); await press();
  A.eq(posts[4].maxIters, 40, 'a count is sent as it was typed');

  // every line of SETTINGS that says work is under way asks for the plain colour (…, 'info')
  const pages = ui.slice(ui.indexOf('  const BG_KEYS ='));
  A.eq(pages.match(/set(?:Act)?Msg\('[^']*…'\)/g) || [], [], 'no progress line is left in the red of a failure');
  A.ok((pages.match(/set(?:Act)?Msg\('[^']*…', 'info'\)/g) || []).length >= 11, 'and they are all still said');
  A.report('settings-seconds.test');
})().catch(e => { console.error(e); process.exit(1); });
