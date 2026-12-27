/* test/armed-question.test.js: a "press again to confirm" belongs to ONE thing and does not stay open for good (0.17 release hold).

   Found by a code audit and reproduced in the running app:
   - restore points shared one timer: arming a second row left the first on CONFIRM for good, and one press much later rolled the workspace back;
   - a Telegram bot's FORGET stayed on SURE? for good when its list was redrawn while it asked;
   - keys that stay while the thing they act on changes answered for the next thing: CAN'T DO IT in STEP-IN, STOP at a desk, DELETE of a made prop;
   - a key taken out of the page while it asked, and put back, was still armed;
   - the paired-phones list was read again every five seconds and took an open SURE? away.
   Driven for real: the shipped files (or the shipped lines) with a clock the test moves. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const APP = path.join(__dirname, '..', 'frontend', 'app');
const read = f => fs.readFileSync(path.join(APP, f), 'utf8').replace(/\r\n/g, '\n');
const between = (src, start, end) => {
  const i = src.indexOf(start), j = src.indexOf(end, i);
  if (i < 0 || j < 0) throw new Error('seam moved: ' + start + ' … ' + end);
  return src.slice(i, j);
};
const lineWith = (src, text) => { const l = src.split('\n').find(x => x.includes(text)); if (!l) throw new Error('line moved: ' + text); return l; };
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function clock() {
  const c = { now: 0, list: [], id: 0 };
  c.setTimeout = (fn, ms) => { c.list.push({ id: ++c.id, at: c.now + ms, fn }); return c.id; };
  c.clearTimeout = id => { c.list = c.list.filter(t => t.id !== id); };
  c.go = ms => { const end = c.now + ms; for (;;) { const t = c.list.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; c.now = t.at; c.clearTimeout(t.id); t.fn(); } c.now = end; };
  return c;
}
function button(text) {
  const on = [];
  return { textContent: text, dataset: {}, disabled: false, isConnected: true, classList: { add() {}, remove() {} },
    addEventListener: (t, fn) => { if (t === 'click') on.push(fn); }, removeEventListener() {}, click() { on.slice().forEach(fn => fn({ preventDefault() {} })); } };
}
function helper(c) {
  const sandbox = { setTimeout: c.setTimeout, clearTimeout: c.clearTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('armconfirm.js'), sandbox);
  return sandbox.ArmConfirm;
}

/* ---------- 1. the shared two-press helper ---------- */
{
  const c = clock(), Arm = helper(c), b = button('DELETE'); let done = 0;
  Arm.wire(b, { armedLabel: 'SURE?', onConfirm: () => { done++; } });
  b.click(); b.isConnected = false; c.go(5000); b.isConnected = true;
  A.eq(b.textContent, 'DELETE', 'a key that was out of the page when its question ran out is at rest when it comes back');
  b.click(); A.eq([b.textContent, done], ['SURE?', 0], '…and one press on it asks again');
  b.click(); A.eq(done, 1, '…and the second confirms');
}
{
  const c = clock(), Arm = helper(c), b = button('STOP'), did = []; let id = 'one', off = 0;
  Arm.wire(b, { armedLabel: 'SURE?', about: () => id, onDisarm: () => { off++; }, onConfirm: () => did.push(id) });
  b.click(); id = 'two'; b.click();
  A.eq([did, b.textContent], [[], 'SURE?'], 'a question about one thing is not answered for the next one: the press asks again');
  b.click(); A.eq(did, ['two'], '…and the next press answers it');
  b.click(); Arm.recheck(b); A.eq(b.textContent, 'SURE?', 'a repaint while nothing changed keeps the question');
  id = 'three'; off = 0; Arm.recheck(b); A.eq([b.textContent, off], ['STOP', 1], 'a repaint after the change puts the key at rest');
  Arm.recheck(button('x')); Arm.recheck(null);
  A.eq(did, ['two'], 'and a repaint never confirms');
}

/* ---------- 2. the keys that outlive what they act on: the shipped lines ---------- */
function site(file, wireText, names) {
  const src = read(file), c = clock(), ctx = Object.assign({ ArmConfirm: helper(c), sfx() {} }, names);
  vm.createContext(ctx);
  vm.runInContext(lineWith(src, wireText), ctx);
  return { src, ctx, clock: c };
}
{
  const live = [{ id: 'A' }, { id: 'B' }], did = []; let at = live[0];
  const b = button('CAN\'T DO IT'), s = site('stepin.js', 'ArmConfirm.wire(cancelBtn', { cancelBtn: b, focused: () => at, act: k => did.push(k + ' ' + at.id) });
  b.click(); at = live[1]; b.click();
  A.eq(did, [], 'STEP-IN: asked about one agent, the press after switching to another does not turn that one down');
  b.click(); A.eq(did, ['cancel B'], '…and the next press does');
  b.click(); at = null; s.ctx.cancel = b; vm.runInContext(lineWith(s.src, 'ArmConfirm.recheck(cancel)'), s.ctx);
  A.eq(b.textContent, 'CAN\'T DO IT', '…and the view\'s own repaint puts the key at rest when that request is over');
}
{
  const did = []; let run = { runId: 'r1' };
  const b = button('STOP'), s = site('deskscreen.js', 'ArmConfirm.wire(stop', { stop: b, view: () => ({ live: run }), doStop: () => did.push(run.runId) });
  b.click(); run = { runId: 'r2' }; b.click();
  A.eq(did, [], 'DESK: STOP asked about one run is not answered for the next run');
  b.click(); A.eq(did, ['r2'], '…and the next press stops it');
  b.click(); run = null; s.ctx.body = { querySelector: () => b }; vm.runInContext(lineWith(s.src, 'ArmConfirm.recheck(body'), s.ctx);
  A.eq(b.textContent, 'STOP', '…and the desk\'s own repaint puts the key at rest when the run is over');
}
{
  const src = read('build.js'), did = [], b = button('DELETE'), floor = ['lamp', 'lamp', 'couch'].map(t => ({ t })), c = clock();
  const ctx = vm.createContext({ ArmConfirm: helper(c), sfx() {}, delBtn: b, del: b, mine: {}, busy: false, propType: 'plant', UserProps: { get: id => ({ id }) }, station: { props: () => floor }, box: { querySelector: () => b } });
  ctx.deleteMadeProp = () => did.push(ctx.propType);
  vm.runInContext(between(src, 'const delBtn = box.querySelector(', 'box.querySelector(\'#refit-makeprop-door\')').replace('const delBtn = box.querySelector(', 'const _own = box.querySelector('), ctx);
  ctx.propType = 'couch'; b.click();
  A.ok(/removes 1 placed copy /.test(b.textContent), 'MADE PROP: the question counts the placed copies of the prop picked now: ' + b.textContent);
  ctx.propType = 'lamp'; b.click();
  A.eq(did, [], 'MADE PROP: a question about one prop does not delete the one picked after it');
  A.ok(/removes 2 placed copies /.test(b.textContent), '…it asks again, with that prop\'s count: ' + b.textContent);
  b.click(); A.eq(did, ['lamp'], '…and the next press deletes it');
  b.click(); ctx.propType = 'couch'; vm.runInContext(lineWith(src, 'ArmConfirm.recheck(del)'), ctx);
  A.eq(b.textContent, 'DELETE', '…and picking another prop puts the key at rest');
}

/* ---------- 3. CHANNELS: the bots list is redrawn while a row asks ---------- */
{
  const c = clock(), ctx = vm.createContext({ setTimeout: c.setTimeout, clearTimeout: c.clearTimeout }); let gone = 0;
  vm.runInContext(between(read('windows/messaging.js'), 'const armTimers = {};', 'let zeroChannelHintShown') + '\nthis.armed = armed;', ctx);
  const press = b => ctx.armed('tg-bot-forget-11', b, '⌫', '⌫ SURE?', () => { gone++; });
  const first = button('⌫'), again = button('⌫');
  press(first); c.go(1000); first.isConnected = false;   // the list was read again: the row and its key are new
  press(again); c.go(1500); A.eq(again.textContent, '⌫ SURE?', 'CHANNELS: the first key\'s time running out leaves the new key\'s question alone');
  c.go(5000); A.eq([again.textContent, gone], ['⌫', 0], 'CHANNELS: a bot\'s FORGET goes back to rest by itself');
  press(again); A.eq(gone, 0, '…so one press much later only asks');
  press(again); A.eq(gone, 1, '…and two presses forget the bot');
}

/* ---------- 4. SETTINGS › REMOTE: the list is not read again under an open question ---------- */
async function remote() {
  let reads = 0, armed = false, poll = null;
  const plain = () => ({ innerHTML: '', textContent: '', hidden: false, checked: false, disabled: false, classList: { toggle() {} }, querySelectorAll: () => [] });
  const parts = {}, el = { isConnected: true, innerHTML: '', querySelector: sel => sel.startsWith('[data-armed') ? (armed ? {} : null) : (parts[sel] = parts[sel] || plain()) };
  const ctx = { U: { esc: String }, Date, Math, Set, JSON, clearInterval() {}, setInterval: (fn, ms) => { if (ms === 5000) poll = fn; return 1; },
    fetch: async () => { reads++; return { ok: true, status: 200, json: async () => ({ ok: true, enabled: true, devices: [] }) }; } };
  ctx.globalThis = ctx;
  vm.runInNewContext(read('remote-devices.js'), ctx);
  ctx.RemoteDevices.mount(el); await settle();
  poll(); await settle(); A.eq(reads, 2, 'REMOTE: the list is read again on its own');
  armed = true; poll(); await settle(); A.eq(reads, 2, 'REMOTE: …but not while a phone\'s REMOVE is asking');
  armed = false; poll(); await settle(); A.eq(reads, 3, 'REMOTE: …and again once that is over');
}

/* ---------- 5. RECORD › RESTORE: the shipped window ---------- */
async function rewind() {
  const c = clock(), restored = [], on = {}, node = () => ({ innerHTML: '', textContent: '', className: '', addEventListener(t, fn) { this.on = fn; } });
  const els = { '#rw-list': node(), '#rw-msg': node(), '#rw-refresh': node() }, msg = els['#rw-msg'];
  const ctx = vm.createContext({ console, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, Date, encodeURIComponent, window: {},
    StationUI: { h: { esc: String, sfx() {}, notify() {}, fmtRel: () => '1h ago', present: [{ id: 'nova', name: 'NOVA' }], sel: 0 } },
    Harness: { api: { get: async () => ({ ok: true, enabled: true, snapshots: [] }), post: async (u, b) => { restored.push(b.snapshotId); return { j: { ok: true } }; } } } });
  vm.runInContext(read('windows/rewind.js'), ctx);
  ctx.window.DossierLanes[0]({ querySelector: sel => els[sel] || null }).wire(); await settle();
  const row = id => { const b = button('↶ RESTORE'), r = { dataset: { id, when: id + ' ago', root: 'here' } }; b.closest = sel => sel.startsWith('button') ? b : r; return b; };
  const press = async b => { els['#rw-list'].on({ target: b }); await settle(); };
  const said = () => msg.innerHTML || msg.textContent;
  // two listed points: which row's keys carry the line that says what a restore undoes
  let beside = '';
  const listed = id => ({ dataset: { id }, querySelector: () => ({ append(n) { if (n === msg) beside = id; } }) });
  els['#rw-list'].querySelectorAll = () => [listed('one'), listed('two')]; els['#rw-list'].after = () => { beside = 'below the list'; };

  let one = row('one'), two = row('two');
  await press(one); A.ok(one.textContent === '↶ CONFIRM' && /one ago/.test(msg.innerHTML), 'RESTORE: the first press asks and names the point');
  A.eq(beside, 'one', 'RESTORE: what it undoes stands beside the CONFIRM that asks, never below the whole list');
  c.go(2000); await press(two); A.eq(beside, 'two', '…and moves to the point asked about next');
  A.eq([one.textContent, two.textContent], ['↶ RESTORE', '↶ CONFIRM'], 'RESTORE: asking about another point takes the first question back');
  A.ok(/two ago/.test(msg.innerHTML), '…and the line names the one that asks');
  c.go(4000); A.eq(two.textContent, '↶ CONFIRM', '…which has its own full five seconds');
  c.go(60000); A.eq([one.textContent, two.textContent, said()], ['↶ RESTORE', '↶ RESTORE', ''], 'RESTORE: a minute later no row is still asking');
  await press(one); A.eq(restored, [], '…so ONE press rolls nothing back');
  await press(one); A.eq(restored, ['one'], '…and a second press restores that point');
  A.eq([msg.textContent, beside], ['✓ restored.', 'one'], '…and says so, beside that point, in the list read again');

  one = row('one'); msg.innerHTML = msg.textContent = '';
  await press(one); els['#rw-refresh'].on(); await settle();
  A.eq([one.textContent, said()], ['↶ RESTORE', ''], 'RESTORE: reading the list again drops the open question and its line');
}

Promise.all([remote(), rewind()]).then(() => A.report('armed-question.test'), e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
