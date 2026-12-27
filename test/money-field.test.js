'use strict';
/* test/money-field.test.js: an amount a person types is read once, by U.money (frontend/js/util.js), in every money field (12-24).
   Chrome's number field drops the comma of "2,50" and leaves 250, and gives '' for "5-10", which the pages took as "no limit".
   Locks: what the reader makes of each writing; that every money field keeps the text it was given; and the three places that
   decide on it here: a workflow's limits, a goal's daily limit, a run's charge. The spending limits: budget-authority-ui.test.js.
   Last, the SSH port: text that is no number was saved as port 22. */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const A = require('./_assert.js');
const U = require('../frontend/js/util.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'frontend', f), 'utf8');
const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0) throw Error('not found: ' + from); return s.slice(a, b); };
const tick = () => new Promise(r => setImmediate(r));
const panel = read('app/workflowpanel.js'), ui = read('app/stationui.js'), loops = read('app/windows/loops.js');

(async () => {
  // 1. the reader
  for (const [typed, n] of [['2.50', 2.5], ['2,50', 2.5], ['0,01', 0.01], [',5', 0.5], ['2,', 2], ['0,125', 0.125], ['1000', 1000], ['12,5', 12.5], [' 7 ', 7], ['0', 0], ['.5', 0.5], ['1.5', 1.5]])
    A.eq(U.money({ value: typed }), { n, empty: false, why: '' }, JSON.stringify(typed) + ' is ' + n);
  for (const typed of ['1,000', '12,500', '1,000.50', '1.000,50', '1,2,3', '5-10', '1e', '1e400', '$5', 'ten', ',', '.', '-'])
    A.ok(/^that is not a number/.test(U.money({ value: typed }).why) && !U.money({ value: typed }).empty, JSON.stringify(typed) + ' is refused, never guessed');
  A.eq(U.money({ value: '-5' }).why, 'enter 0 or more', 'an amount is not negative');
  A.eq(U.money({ value: '' }), { n: 0, empty: true, why: '' }, 'an empty field is empty');
  A.ok(U.money({ value: '', validity: { badInput: true } }).why && !U.money({ value: '', validity: { badInput: true } }).empty, 'a number field that hides what it cannot read is not empty');

  // 2. every money field keeps its text: none is a number field
  const field = (s, id) => (new RegExp('<input id="' + id + '"[^>]*>').exec(s) || [''])[0];
  for (const id of ['bg-perRun', 'bg-perAgent', 'bg-perDay', 'bg-global']) A.ok(/type="decimal" inputmode="decimal"/.test(field(ui, id)), id + ' keeps what is typed');
  A.ok(/type="decimal" inputmode="decimal"/.test(field(loops, 'lp-cap')), 'the daily limit of a goal too');
  A.ok(/usd\.setAttribute\('type', 'decimal'\)/.test(ui), 'the charge of an interrupted run too');
  A.ok(/input\[type=decimal\]\.key-input,[^{]*input\[type=number\]\.key-input \{/.test(read('css/app-windows.css')), 'and it looks like the number fields beside it');
  A.ok(/input\[type="decimal"\]:not\(\[readonly\]\),[^{]*input:is\(\[type="number"\][^{]*\{/.test(read('css/vector.css')), 'in the chrome look as well');

  // 3. a workflow's limits: the real field builder and the real save
  const save = () => {
    const nums = ['maxHops', 'maxUsdPerMessage', 'maxUsdPerDay'].map(k => ({ value: '', dataset: { k }, bad: false, classList: { toggle(c, on) { this.n.bad = on; } } }));
    nums.forEach(n => { n.classList.n = n; });
    const sent = [], note = { textContent: '' };
    const station = { setPropLimits: (id, l) => { sent.push(l); return { ok: true, limits: l, clamped: [] }; } };
    const run = vm.runInNewContext('let lbSaved = \'{"maxUsdPerMessage":3}\';' + cut(panel, '    const lbName = k =>', '    el._saveLimits = saveLimits;') + ';saveLimits',
      { U, lbNums: nums, lbNote: note, p: { id: 'in' }, lbDefaultNote: 'blank = station default', H: { station: () => station, sfx() {}, flashTip() {} } });
    return { nums, sent, note, run };
  };
  for (const odd of ['5-10', '1,000', 'ten', '-5']) {
    const w = save(); w.nums[1].value = odd; w.nums[2].value = '9'; w.run();
    A.eq(w.sent, [], 'workflow limit ' + odd + ': the saved limits stay');
    A.ok(/^\$ per message: (that is not a number|enter 0 or more).*Nothing was saved\.$/.test(w.note.textContent) && w.nums[1].bad && !w.nums[2].bad, 'and the panel says which field: ' + w.note.textContent);
    A.eq(w.nums[1].value, odd, 'the text stays to be corrected');
    w.nums[1].value = '2,50'; w.run();
    A.eq(JSON.parse(JSON.stringify(w.sent)), [{ maxUsdPerMessage: 2.5, maxUsdPerDay: 9 }], 'corrected: 2,50 is saved as 2.5'); A.ok(!w.nums[1].bad, 'and the mark goes');
  }
  { const w = save(); w.run(); A.eq(w.sent, [null], 'really empty: back to the station default'); }
  { const w = save(); Object.assign(w.nums[0], { value: '', validity: { badInput: true } }); w.run(); A.eq(w.sent, [], 'an unreadable number of stages clears nothing either'); }
  const limField = vm.runInNewContext(cut(panel, '    const limField =', '    /* SEND IT A JOB') + ';limField', { esc: String, limVal: () => '' });
  A.ok(/type="decimal"/.test(limField('lb-msg', 'maxUsdPerMessage', '', '2.00', '0.05')) && /type="number"/.test(limField('lb-hops', 'maxHops', '', '6', '1')), 'its two money fields keep their text, the stages stay a number field');

  // 4. the SSH port
  const press = vm.runInNewContext('(function (crewList, Harness, notify, refreshExecutionProfiles) {' + cut(ui, "        crewList.querySelectorAll('[data-ssh-save]')", "        crewList.querySelectorAll('[data-ssh-sync]')") + '})');
  for (const [value, badInput, port] of [['', true, null], ['', false, 22], ['2222', false, 2222]]) {
    const posts = [], said = [], fields = { '[data-ssh-port]': { value, validity: { badInput }, focus() { this.on = true; } } };
    const box = { getAttribute: () => 'nova', querySelector: q => fields[q] || null }, button = { closest: () => box, addEventListener(k, f) { this.go = f; } };
    press({ querySelectorAll: () => [button] }, { api: { post: async (u, b) => { posts.push(b); return { ok: true, status: 200, j: { ok: true, ready: true } }; } } }, t => said.push(t), () => {});
    button.go(); await tick();
    if (badInput) { A.eq(posts, [], 'a port that is no number is not saved as 22'); A.ok(/^SSH port: that is not a number/.test(said[0]) && fields['[data-ssh-port]'].on && !button.disabled, 'it is said, and the key stays usable: ' + said[0]); }
    else A.eq(posts.map(b => b.port), [port], value ? 'a real port is saved' : 'an empty field is the usual port');
  }
  A.report('money-field');
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
