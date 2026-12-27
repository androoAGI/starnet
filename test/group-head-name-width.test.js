/* node test/group-head-name-width.test.js — THE HEAD OF A GROUP KEEPS THE LEAD'S NAME READABLE (0.17.0, walked by hand).
   A paused group of two whose lead waits for an answer showed a sliver of the name (2 of its 36 pixels): the word Paused and the key
   "Answering ATLAS" took the room. When the last name left is still cut, the key says its short form, which it has had for narrow heads. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), A = require('./_assert.js');
const src = fs.readFileSync(path.join(__dirname, '../frontend/app/group-chat.js'), 'utf8');
const ctx = vm.createContext({}); vm.runInContext(A.fnBody(src, 'function fitPeople(people)') + '\nthis.fit = fitPeople;', ctx);

/* two members on one line of `room` pixels; the name of the last one left gets what `left` says */
function head(names, room, left) {
  const cls = new Set(), more = { hidden: true, textContent: '' };
  const classList = { add: c => cls.add(c), toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c); } };
  const persons = names.map(w => ({ hidden: false, querySelector: () => ({ scrollWidth: w, get clientWidth() { return cls.has('gc-folded') ? Math.min(w, left) : w; } }) }));
  return { cls, more, persons, people: { isConnected: true, classList, clientHeight: 28, querySelector: s => s === '.gc-more' ? more : null, querySelectorAll: () => persons,
    get scrollHeight() { return persons.filter(p => !p.hidden).reduce((n, p) => n + p.querySelector().scrollWidth + 29, 0) > room ? 59 : 28; } } };
}
const cut = (names, room, left) => { const h = head(names, room, left); ctx.fit(h.people); return [h.cls.has('gc-cut'), h.more.hidden ? '' : h.more.textContent]; };
A.eq(cut([36, 30], 53, 2), [true, '+1'], 'a sliver of the last name: the head says so');
A.eq(cut([36, 30], 101, 36), [false, '+1'], 'the last name fits: the key keeps its words');
A.eq(cut([36, 30], 200, 36), [false, ''], 'both fit: nothing gives way');
const h = head([36, 30], 53, 2); ctx.fit(h.people); h.people.clientHeight = 99; ctx.fit(h.people); A.ok(!h.cls.has('gc-cut'), 'room again: the words are back');
A.ok(/#gc-header:has\(\.gc-cut\) #gc-mode-info\{display:none\}/.test(src) && /#gc-header:has\(\.gc-cut\) #gc-short\{display:block\}/.test(src), 'then the key shows its short form');
A.report('group-head-name-width');
