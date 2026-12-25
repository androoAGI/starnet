/* node test/channels.forget-ends-pairing.test.js — THE PAIRING CODE OF A CHANNEL, FROM CONNECT TO PAIRED (0.17.0, walked by hand).
   The real CHANNELS window in a small DOM, its answers written by the test.
   After FORGET the Telegram page still said a pairing code was active with no bot to send it to, and after REMOVE CONFIGURATION Signal said
   "press PAIR OWNER for a new one", a key that is only there while something is saved. The code itself stood in the line under CONNECT while the
   step that asks for it showed none; a paired channel went on asking for it and kept a CONNECT that did nothing; a No to StarNet's own
   question read like an error of the token. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), A = require('./_assert.js');
const { page, event } = require('./helpers/page-dom.js');
const src = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/messaging.js'), 'utf8');
const IDS = ['telegram', 'discord', 'slack', 'matrix', 'signal'], tick = () => new Promise(r => setTimeout(r, 0));

async function station(id, pre) {
  const p = page('<div id="win"></div>'), document = p.document || p, body = document.querySelector('#win');
  const none = () => ({ connected: false, configured: false, state: 'off', ownerLocked: false, ownerPairingActive: false, bots: [] });
  const all = Object.fromEntries(IDS.map(x => [x, none()])), posts = [], copied = [];
  let answer = { ok: true, status: 200, j: {} }, build = null;
  const ctx = vm.createContext({ console, document, URL, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    U: { bus: { on() {} }, copyText: t => { copied.push(t); return Promise.resolve(true); } },
    fetch: async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(all)) }),
    Harness: { getProv: () => 'openrouter', getKey: () => 'k', getModel: () => 'm', configured: () => true, api: { why: r => r.j.error, post: async (url, b) => { posts.push([url, b]); return answer; } } },
    StationUI: { registerWindow: (k, t, fn) => { build = fn; }, h: { sfx() {}, notify() {}, openTerm() {}, present: [{ id: 'agent', name: 'ULTRON' }],
      mountConsole(host, name, list) { for (const s of list) { const pane = document.createElement('div'); host.appendChild(pane); s.build(pane); } } } } });
  vm.runInContext(src, ctx, { filename: 'messaging.js' });
  build(body);
  const el = x => body.querySelector('#' + pre + '-' + x), step = body.querySelector('#' + pre + '-owner');
  const s = { posts, copied, el, step,
    status: async st => { all[id] = Object.assign(none(), { agentName: 'ULTRON' }, st); await build._refresh(); },
    press: async (x, a, st) => { if (a) answer = a; if (st) all[id] = Object.assign(none(), { agentName: 'ULTRON' }, st); el(x).click(); for (let i = 0; i < 12; i++) await tick(); },
    line: x => { const l = step.querySelector('.ch-pair-code'); return l && l.querySelector(x); },
    code: () => { const c = s.line('code'); return c ? c.textContent : ''; },
    shown: x => el(x).style.display !== 'none', msg: () => el('msg').textContent, state: () => el('owner-state').textContent };
  await s.status({});
  return s;
}
const made = { ok: true, status: 200, j: { ok: true, pairingRequired: true, pairingCode: '1234' } };
const starting = { configured: true, state: 'connecting', ownerPairingActive: true }, up = { configured: true, connected: true, state: 'up', ownerPairingActive: true };
const paired = { configured: true, connected: true, state: 'up', ownerLocked: true, acceptingDms: true };
const fill = { telegram: { token: '1:abc' }, signal: { endpoint: 'http://127.0.0.1:8080', account: '+15551234567' } };

(async () => {
  for (const [id, pre, say] of [['telegram', 'tg', '/pair 1234'], ['signal', 'sg', 'pair 1234']]) {
    const open = async () => { const s = await station(id, pre); for (const k in fill[id]) s.el(k).value = fill[id][k]; return s; };
    const note = s => s.step.querySelector('.ch-note');
    let s = await open();
    A.eq([s.code(), s.state(), note(s).hidden], ['', 'not paired', false], pre + ': before CONNECT the step says how it goes and shows no code');

    // the code stands in the step that asks for it, through every repaint, with a key that copies it
    await s.press('connect', made, starting);
    A.eq([s.code(), s.state(), s.msg()], [say, 'waiting for your message', 'Connecting… Now pair your account in step 3.'], pre + ': a channel that is starting shows its code in step 3');
    await s.status(up);
    A.eq([s.code(), s.msg()], [say, 'Connected. Now pair your account in step 3.'], pre + ': the connection does not take the code away');
    A.ok(!/CONNECTED/.test(s.el('status').textContent) && /pair your account \(step 3\)/.test(s.el('status').textContent), pre + ': a channel that refuses every message is not called CONNECTED');
    const copy = s.line('button'); if (copy) copy.click(); await tick();
    A.eq([s.copied, copy && copy.textContent], [[say], 'COPIED'], pre + ': COPY CODE copies the whole message');

    // paired: nothing left to send, and no CONNECT until something new is typed
    await s.status(paired);
    A.eq([s.code(), s.state(), note(s).hidden], ['', 'paired', true], pre + ': a paired step asks for nothing');
    A.ok(/^✓ connected/.test(s.msg()) && s.el('status').textContent === '● CONNECTED', pre + ': and the page says it is connected');
    if (id === 'telegram') s.el('token').value = '';   // CONNECT emptied it in the window; the fields of Signal keep what is saved
    await s.status(Object.assign({}, paired, id === 'signal' ? fill.signal : {}));
    A.eq([s.shown('connect'), s.shown('disconnect')], [false, true], pre + ': a connected channel has no CONNECT');
    const field = s.el(id === 'telegram' ? 'token' : 'account'); field.value = 'something new'; field.dispatchEvent(event('input'));
    A.eq([s.shown('connect'), s.el('connect').textContent], [true, '⏼ RECONNECT'], pre + ': something new typed brings the key back');

    // what ends a code
    s = await open(); await s.press('connect', made, starting); await s.status(up);
    await s.status(Object.assign({}, up, { ownerPairingActive: false })); A.ok(/expired/.test(s.msg()) && s.code() === '', pre + ': a saved one says that its code expired');
    s = await open(); await s.press('connect', made, starting); await s.status(up);
    await s.status({ ownerPairingActive: true }); A.eq([s.state(), s.msg(), s.code()], ['not paired', '', ''], pre + ': forgotten in another window: the code and its sentence go');
    s.el('msg').textContent = 'forgotten'; await s.status({ ownerPairingActive: false }); A.eq([s.state(), s.msg()], ['not paired', 'forgotten'], pre + ': the answer to FORGET stays, the code running out later says nothing');

    // the person's own No
    s = await open(); await s.press('connect', { ok: false, status: 403, declined: true, j: { error: 'Confirm this change first: pair a Telegram owner' } });
    A.eq([s.msg(), s.el('msg').className], ['Cancelled. Press CONNECT again when you are ready.', 'msg info'], pre + ': a No is no error, and names the key that asks again');
    await s.status(up); await s.press('owner-pair');
    A.eq(s.msg(), 'Cancelled. Press PAIR OWNER again when you are ready.', pre + ': the same for PAIR OWNER');
    await s.press('owner-pair', { ok: true, status: 200, j: { code: '1234' } }); A.eq([s.code(), s.msg()], [say, ''], pre + ': a new code stands in step 3 too');
    await s.press('owner-pair', { ok: false, status: 500, j: { error: 'the disk is full' } }); A.ok(/could not issue a pairing code: the disk is full/.test(s.msg()), pre + ': a real failure still says why');
  }
  // no code was made: the sentence that sends to PAIR OWNER goes with the pairing (done in another window)
  const s = await station('telegram', 'tg'); s.el('token').value = '1:abc';
  await s.press('connect', { ok: true, status: 200, j: { ok: true, pairingRequired: true, pairingError: 'no code' } }, starting);
  await s.status(Object.assign({}, up, { ownerPairingActive: false })); A.ok(/press PAIR OWNER in step 3\.$/.test(s.msg()), 'no code yet: the key that makes one is named');
  await s.status(paired); A.ok(/^✓ connected/.test(s.msg()), 'and the sentence does not stay on a paired channel');
  A.report('channels.forget-ends-pairing');
})().catch(e => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
