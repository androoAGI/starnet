'use strict';
/* The production coaching view with a live, separate COMMS draft behind it. */
const assert = require('node:assert/strict');
const { station } = require('./helpers/comms-dom.js');
const { ctx, doc, host, input, logEl, find } = station({ sources: ['frontend/app/improvechat.js'] });
const chat = ctx.window.ImproveChat;
const game = doc.createElement('div');
game.id = 'screen-game';
game.classList.add('comms-expanded');
doc.body.appendChild(game);
game.appendChild(host);
host.hidden = true;
input.value = 'Unsent session draft';
logEl.textContent = 'Ordinary COMMS';
logEl.scrollTop = 238;
const trigger = game.appendChild(doc.createElement('button'));
trigger.focus();
const calls = [];
const view = {
  key: 'run-A/2', workflow: 'Weekly digest', step: 2, agent: 'SOL',
  instruction: 'Keep the sources', received: '<img src=x>', produced: 'Proof\n<strong>here</strong>',
  files: ['report.md', '<script>'], messages: [], draft: '',
  onDraft: text => { view.draft = text; }, onSend: text => calls.push(text),
  onUse: () => calls.push('use'), onClose: () => calls.push('close')
};
function one(cls) {
  const nodes = find(cls);
  assert.equal(nodes.length, 1, cls);
  return nodes[0];
}
function type(text) {
  const el = one('ic-input');
  el.value = text;
  el.dispatch('input');
}
function key(name, extras) {
  const ev = { key: name, target: one('ic-input'), stopPropagation() {}, preventDefault() { this.defaultPrevented = true; }, ...extras };
  one('improve-chat').dispatch('keydown', ev);
  return ev.defaultPrevented;
}
assert.ok(chat.open(view));
assert.ok(!host.hidden && host.classList.contains('improve-active'));
assert.ok(!game.classList.contains('comms-expanded'));
assert.equal(one('ic-label').textContent, 'Coaching · Weekly digest (Step 2)');
assert.match(one('improve-head').textContent, /SOL/);
assert.deepEqual(find('ic-value').map(n => n.textContent), [view.instruction, view.received, view.produced, view.files.join('\n')]);
assert.match(one('ic-cost').textContent, /uses your model/);
const coach = one('ic-input');
assert.equal(doc.activeElement, coach);
assert.equal(coach.maxLength, 2000);
assert.ok(one('ic-use').hidden);
one('ic-use').click();
type('   ');
key('Enter');
type('x'.repeat(2001));
key('Enter');
type('  Keep footnotes.  ');
assert.equal(view.draft, coach.value);
key('Enter', { shiftKey: true });
key('Enter', { isComposing: true });
key('Enter', { repeat: true });
assert.deepEqual(calls, []);
assert.ok(key('Enter'));
assert.deepEqual(calls, ['Keep footnotes.']);
const messages = [{ role: 'user', text: 'Keep footnotes.' }];
chat.open({ ...view, messages, draft: '', busy: true });
assert.equal(one('ic-input'), coach);
assert.ok(one('ic-use').hidden && one('ic-send').disabled);
type('More');
one('ic-send').click();
assert.equal(calls.length, 1);
messages.push({ role: 'assistant', text: '<script>run()</script>' });
chat.open({ ...view, messages });
assert.equal(coach.value, 'More');
assert.deepEqual(find('ic-text').map(n => n.textContent), messages.map(m => m.text));
assert.deepEqual(find('ic-speaker').map(n => n.textContent), ['COMMANDER', 'SOL']);
assert.ok(!one('ic-use').hidden && one('ic-use').disabled);
type('');
one('ic-use').click();
one('ic-use').click();
assert.deepEqual(calls, ['Keep footnotes.', 'use']);
chat.open({ ...view, messages, error: 'Try again' });
assert.equal(one('ic-status').textContent, 'Try again');
assert.ok(!one('ic-use').disabled);

let stopped = false;
host.dispatch('drop', { dataTransfer: { types: ['Files'] }, stopImmediatePropagation() { stopped = true; }, preventDefault() {} });
assert.ok(stopped);
chat.open({ ...view, key: 'run-A/3', step: 3, agent: 'MIRA', draft: 'Next' });
assert.equal(one('ic-input').value, 'Next');
assert.equal(find('ic-text').length, 0);
assert.match(one('improve-head').textContent, /MIRA/);
assert.ok(key('Escape'));
assert.equal(calls.at(-1), 'close');
assert.equal(doc.activeElement, trigger);
assert.equal(find('improve-chat').length, 0);
assert.ok(host.hidden && !host.classList.contains('improve-active'));
assert.ok(game.classList.contains('comms-expanded'));
assert.equal(host.listeners.drop.length, 0);
assert.equal(input.value, 'Unsent session draft');
assert.equal(logEl.textContent, 'Ordinary COMMS');
assert.equal(logEl.scrollTop, 238);
chat.open({ ...view, messages });
one('improve-back').click();
chat.open(view);
chat.close();
chat.close();
assert.deepEqual(calls, ['Keep footnotes.', 'use', 'close', 'close']);
console.log('improve-chat.test: OK');
