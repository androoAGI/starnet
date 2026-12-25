'use strict';
/* test/goal-folder-check.test.js — the check command of a new goal belongs to the project folder it was found in (12-24).
   Another folder kept the command of the first one: a folder without a known test, or one the station could not read, still
   showed START and ran the old project's command, and a slow answer about the first folder replaced the one of the second.
   The real START A GOAL form of windows/loops.js runs here with the real goal kinds, on the small DOM of page-dom.js. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { page, event } = require('./helpers/page-dom.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', f), 'utf8');
const tick = () => new Promise(r => setTimeout(r, 0));

function form() {
  const { document } = page('<div class="term"></div>'), body = document.querySelector('.term'), posts = [];
  let lane = null;
  const answers = {};   // folder -> a waiting answer of /api/loops/detect
  const Harness = { api: { why: r => (r.j && r.j.error) || 'no reason', get: async () => ({ loops: [] }), post: (url, p) => {
    posts.push({ url, p });
    if (url === '/api/loops/detect') return new Promise((yes, no) => { (answers[p.path] = answers[p.path] || []).push({ yes, no }); });
    if (url === '/api/loops/testcheck') return new Promise(yes => { answers.try = yes; });
    return Promise.resolve({ ok: true, j: {} });
  } } };
  const h = { esc: String, sfx() {}, notify() {}, fmtRel: String, consoleSection: {}, present: [{ id: 'nova', name: 'Nova' }], sel: 0 };
  const module = { exports: {} };
  const ctx = vm.createContext({ document, console, U: require('../frontend/js/util.js'), module, Harness, Event: function (t) { return event(t, { bubbles: false }); }, setTimeout: () => 0, setInterval: () => 0, clearInterval() {},
    localStorage: { getItem: () => null, setItem() {} }, window: {}, StationUI: { h }, AutomationWindow: { registerLane: f => { lane = f; } } });
  vm.runInContext(read('loop-templates.js'), ctx); ctx.LoopTemplates = module.exports;
  vm.runInContext(read('windows/loops.js'), ctx);
  const made = lane(body);
  for (const s of made.sections) { const el = document.createElement('section'); body.appendChild(el); s.build(el); }
  made.wire();
  const $ = q => body.querySelector(q);
  return { $, body, posts, answers,
    goal: text => { const t = $('#lp-form').querySelector('textarea.lp-p'); t.value = text; t.dispatchEvent(event('input')); },
    typing: v => { $('#lp-dir').value = v; $('#lp-dir').dispatchEvent(event('input')); },
    folder(v) { this.typing(v); $('#lp-dir').dispatchEvent(event('change')); },
    say: async (dir, j, ok = true) => { answers[dir].shift().yes({ ok, j }); await tick(); await tick(); },
    kind: name => { const c = [...body.querySelectorAll('#lp-shapes button')].find(b => b.dataset.tpl === name); c.click(); },
    start: () => !$('#lp-s3').hidden, line: () => $('#lp-checkrow').textContent, press: async () => { $('#lp-create').click(); await tick(); await tick(); },
    sent: url => posts.filter(x => x.url === url).map(x => x.p) };
}

(async () => {
  { // one project: as ever
    const f = form(); f.goal('Fix the tests'); f.folder('C:/a');
    A.ok(!f.start(), 'no START before the project was read');
    await f.say('C:/a', { cmd: 'npm test', why: 'found in package.json' });
    A.ok(f.start() && f.line().includes('npm test'), 'its command is found and START is there');
    f.typing('C:/ab'); A.ok(!f.start(), 'another folder is being typed: the command of the first one does not count for it');
    f.typing('C:/a'); A.ok(f.start(), 'typed back: the command is its own again');
    await f.press(); A.eq(f.sent('/api/loops/testcheck'), [{ path: 'C:/a', cmd: 'npm test' }], 'START tries that command in that folder');
  }
  for (const [what, j, ok] of [['has no known test', { why: 'No recognized check' }, true], ['cannot be read', { error: 'no such folder' }, false]]) {
    const f = form(); f.goal('Fix the tests'); f.folder('C:/a'); await f.say('C:/a', { cmd: 'check-a', why: 'found' });
    f.folder('C:/b'); A.ok(!f.start(), 'the second folder is being read: no START');
    await f.say('C:/b', j, ok);
    A.ok(!f.start() && f.$('#lp-checktext'), 'a second folder that ' + what + ' asks for its command and offers no START');
    await f.press(); A.eq(f.sent('/api/loops/testcheck'), [], 'and nothing of the first folder is run there');
    f.$('#lp-checktext').value = 'check-b'; f.$('#lp-checktext').dispatchEvent(event('input'));
    A.ok(f.start(), 'the command typed for it brings START');
    await f.press(); A.eq(f.sent('/api/loops/testcheck'), [{ path: 'C:/b', cmd: 'check-b' }], 'with that command in that folder');
  }
  { // the answers come in the wrong order
    const f = form(); f.goal('Fix the tests'); f.folder('C:/a'); f.folder('C:/b');
    await f.say('C:/b', { cmd: 'check-b', why: 'found' }); await f.say('C:/a', { cmd: 'check-a', why: 'found' });
    A.ok(f.line().includes('check-b') && !f.line().includes('check-a'), 'a late answer about the first folder changes nothing');
    await f.press(); A.eq(f.sent('/api/loops/testcheck'), [{ path: 'C:/b', cmd: 'check-b' }], 'START runs the command of the chosen folder');
  }
  { // "press START again to go ahead anyway" was said about one project only
    const f = form(); f.goal('Fix the tests'); f.folder('C:/a'); await f.say('C:/a', { cmd: 'check-a', why: 'found' }); await f.press();
    f.folder('C:/b'); await f.say('C:/b', { cmd: 'check-b', why: 'found' });
    f.answers.try({ ok: true, j: { alreadyGreen: true } }); await tick(); await tick();
    await f.press(); A.eq(f.sent('/api/loops').length, 0, 'the late warning about the first project does not wave the second one through');
    A.eq(f.sent('/api/loops/testcheck').length, 2, 'the second one is tried itself');
  }
  { // a goal was started: the next one in the same folder
    const f = form(); f.goal('Fix the tests'); f.folder('C:/a'); await f.say('C:/a', { cmd: 'check-a', why: 'found' }); await f.press();
    f.answers.try({ ok: true, j: {} }); await tick(); await tick();
    A.eq(f.sent('/api/loops').map(p => p.checkCmd), ['check-a'], 'the goal is started');
    f.goal('Now the docs'); A.ok(f.line().includes('check-a') && f.start(), 'the line says that check-a will run, so START is there for the next goal');
    // another kind of goal and back: the folder is still filled in, so it is read again without being picked again
    f.kind([...f.body.querySelectorAll('#lp-shapes button')][1].dataset.tpl); f.kind('build-test-verify'); A.eq(f.$('#lp-dir').value, 'C:/a', 'the folder is remembered');
    A.ok(f.answers['C:/a'].length === 1, 'and read'); await f.say('C:/a', { cmd: 'check-a', why: 'found' }); f.goal('Again');
    A.ok(f.start(), 'so START can appear');
  }
  { // the daily limit (U.money): what cannot be read is no "no limit"
    const f = form(); f.goal('Fix the tests'); f.folder('C:/a'); await f.say('C:/a', { cmd: 'check-a', why: 'found' });
    const cap = v => { f.$('#lp-cap').value = v; f.$('#lp-cap').dispatchEvent(event('input')); }, limit = f.$('#lp-limit');
    for (const odd of ['5-10', '1,000', 'ten', '-1']) {
      cap(odd); A.ok(!f.start() && !limit.hidden && /^Daily limit: (that is not a number|enter 0 or more)/.test(limit.textContent), odd + ': the goal waits and says why: ' + limit.textContent);
      await f.press(); A.eq(f.sent('/api/loops'), [], 'and nothing is started');
    }
    cap('2,50'); A.ok(f.start() && limit.hidden && /\$2\.50 a day/.test(f.$('#lp-ready').textContent), '2,50 is two and a half: ' + f.$('#lp-ready').textContent);
    await f.press(); f.answers.try({ ok: true, j: {} }); await tick(); await tick();
    A.eq(f.sent('/api/loops').map(p => p.perDayUsd), [2.5], 'and that is the limit the station gets');
  }
  A.report('goal-folder-check.test');
})().catch(e => { console.error(e); process.exit(1); });
