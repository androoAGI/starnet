/* node test/channels.forget-ends-pairing.test.js — A FORGOTTEN CHANNEL HAS NO PAIRING CODE (0.17.0, walked by hand).
   After FORGET the Telegram page still said "pairing code active - awaiting /pair" with no bot to send it to, and after REMOVE CONFIGURATION
   Signal said "click PAIR OWNER for a fresh one", a key that is only there while something is saved. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), A = require('./_assert.js');
const { page } = require('./helpers/page-dom.js');
const src = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/messaging.js'), 'utf8');

function station(pre) {
  const p = page(['status', 'msg', 'owner-state', 'owner-pair', 'owner-revoke'].map(x => '<div id="' + pre + '-' + x + '"></div>').join('')), document = p.document || p;
  const ctx = vm.createContext({ body: document.body, configuredById: {}, pendingConnect: {}, pairingInstruction: {}, savedPlaceholder: {}, paintTelegramBots() {}, disarm() {}, stateClass: () => '',
    setMsg(el, text) { el.textContent = text || ''; } });
  vm.runInContext(A.fnBody(src, 'function paintCard(c, st)') + '\nthis.paint = paintCard;', ctx);
  const c = { id: pre === 'tg' ? 'telegram' : 'signal', pre, verb: 'polling', title: pre === 'tg' ? 'Telegram' : 'Signal' }, el = x => document.querySelector('#' + pre + '-' + x);
  return { paint: st => ctx.paint(c, st), code: text => { ctx.pairingInstruction[c.id] = text; el('msg').textContent = text; }, say: text => { el('msg').textContent = text; }, read: () => [el('owner-state').textContent, el('msg').textContent] };
}
const saved = on => ({ connected: false, configured: on, state: 'off', ownerLocked: false, ownerPairingActive: true });
for (const [pre, active] of [['tg', 'pairing code active - awaiting /pair'], ['sg', 'pairing code active - awaiting pair message']]) {
  const s = station(pre); s.code('send pair 1234'); s.paint(saved(true));
  A.eq(s.read(), [active, 'send pair 1234'], pre + ': a saved channel with an open code says so');
  s.say('forgotten'); s.paint(saved(false)); A.eq(s.read(), ['not paired', 'forgotten'], pre + ': forgotten: no code, and the answer stays');
  s.paint(Object.assign(saved(false), { ownerPairingActive: false })); A.eq(s.read(), ['not paired', 'forgotten'], pre + ': the code running out later says nothing');
  const other = station(pre); other.code('send pair 1234'); other.paint(saved(false)); A.eq(other.read(), ['not paired', ''], pre + ': forgotten in another window: the instruction goes');
  const old = station(pre); old.code('send pair 1234'); old.paint(Object.assign(saved(true), { ownerPairingActive: false })); A.ok(/expired/.test(old.read()[1]), pre + ': a saved one still says that its code expired');
  const start = station(pre); start.code('send pair 1234'); start.paint(Object.assign(saved(false), { state: 'connecting' })); A.eq(start.read(), [active, 'send pair 1234'], pre + ': a channel that is starting keeps its code');
}
A.report('channels.forget-ends-pairing');
