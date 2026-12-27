/* node test/routine-deps-edit.test.js — the ROUTINES panel's EDIT reaches a routine's upstream list (routine-deps, 2026-11-30).
   A routine reading a deleted routine's results kept its id, every fire failed on it, and only the CREATE form had the field.
   This lifts the form's own helpers out of frontend/app/windows/routines.js (contextEdit, contextNames, contextPicks, deletedWithReaders)
   and walks the round trip the form makes: the saved list fills the field, the edited text becomes the patch (sent only when
   changed), the REAL cron-store applies it, and the form's read-back check accepts what the station stored. Source locks pin
   that the form is wired to them: the field, the patch, the grants question only for a NEW upstream, and the delete toast. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cronStore = require('../sidecar/cron-store.js');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'windows', 'routines.js'), 'utf8');
const from = SRC.indexOf('  const CONTEXT_ID = ');
const to = SRC.indexOf('\n  }', SRC.indexOf('  function deletedWithReaders(')) + 4;
A.ok(from > 0 && to > from, 'the edit form\'s upstream helpers are found in routines.js');
const ctx = vm.createContext({ esc: require('./helpers/frontend-esc').esc });
vm.runInContext(SRC.slice(from, to) + '\n;globalThis.H = { contextEdit, contextNames, contextPicks, contextTicked, deletedWithReaders, CONTEXT_MAX };', ctx);
const H = ctx.H;
const plain = v => JSON.parse(JSON.stringify(v));

// ---- contextEdit: what the field's text means against what the routine reads now ----
{
  const was = ['up-a', 'up-c'];
  const same = plain(H.contextEdit(was, ' up-a ,up-c, '));
  A.eq(same, { list: ['up-a', 'up-c'], changed: false, adds: [], bad: [] }, 'the saved list, as the field shows it, is no change (nothing is sent)');
  A.eq(plain(H.contextEdit(was, 'up-c')), { list: ['up-c'], changed: true, adds: [], bad: [] }, 'removing the stale upstream is a change that adds nothing');
  A.eq(plain(H.contextEdit(was, '')), { list: [], changed: true, adds: [], bad: [] }, 'clearing the field removes every upstream');
  A.eq(plain(H.contextEdit(was, 'up-c, up-a')), { list: ['up-c', 'up-a'], changed: true, adds: [], bad: [] }, 'a reorder is sent, and adds nothing');
  A.eq(plain(H.contextEdit(was, 'up-c, up-e, up-e')), { list: ['up-c', 'up-e'], changed: true, adds: ['up-e'], bad: [] }, 'a new upstream is named in adds, once');
  A.eq(plain(H.contextEdit(null, '')), { list: [], changed: false, adds: [], bad: [] }, 'a routine with no upstreams and an empty field sends nothing');
  A.eq(plain(H.contextEdit(null, 'my routine')).bad, ['my routine'], 'a name that is no routine ID is caught before the save');
  A.eq(H.CONTEXT_MAX, 8, 'the form caps the list where the station does');
}

// ---- contextNames: the note under the field names each upstream; a deleted one says so ----
{
  const jobs = [{ id: 'up-c', name: 'Market notes' }];
  A.eq(H.contextNames(['3f2a9c10-dead-beef-0000-000000000000', 'up-c'], jobs), '⚠ 3f2a9c10… (deleted), Market notes', 'a deleted upstream reads as deleted, a live one by its name');
}

// ---- contextPicks: what is ticked, by name (nobody can know an ID) ----
{
  const { page } = require('./helpers/page-dom.js'), jobs = [{ id: 'me', name: 'Digest' }, { id: 'up-a', name: 'Mail <list>' }, { id: 'up-b', name: 'Prices' }, { id: 'up-c', name: 'Notes' }];
  const { document } = page(), el = document.createElement('div'), show = (ids, self) => { el.innerHTML = H.contextPicks(ids, jobs, self); return [...el.querySelectorAll('label')].map(l => (l.querySelector('input').checked ? '[x] ' : '[ ] ') + l.textContent); };
  A.eq(show(['up-c', '3f2a9c10-dead'], 'me'), ['[x] Notes', '[x] ⚠ 3f2a9c10… (deleted)', '[ ] Mail <list>', '[ ] Prices'], 'the ones it reads first, then the others by name, never itself');
  A.eq(plain(H.contextTicked(el)), ['up-c', '3f2a9c10-dead'], 'ticks left alone save what was saved, in its order');
  A.eq(plain(H.contextEdit(['up-c', '3f2a9c10-dead'], H.contextTicked(el).join(','))).changed, false, 'which is no change');
  const box = v => [...el.querySelectorAll('input')].find(x => x.value === v);
  box('3f2a9c10-dead').checked = false; box('up-b').checked = true;
  A.eq(plain(H.contextTicked(el)), ['up-c', 'up-b'], 'the deleted one out, another in');
  A.ok(show([]).length === 4 && /No other schedules yet/.test(H.contextPicks([], [], '')), 'NEW SCHEDULE lists every schedule, or says there is none');
}

// ---- deletedWithReaders: the delete's toast ----
A.eq(H.deletedWithReaders([]), 'schedule deleted', 'nothing reads from it: the plain toast');
A.eq(H.deletedWithReaders([{ id: 'b', name: 'Morning digest' }]), 'schedule deleted — Morning digest still reads from it: open EDIT TASK on it to take it out', 'one reader is named');
A.eq(H.deletedWithReaders([{ id: 'b', name: 'Morning digest' }, { id: 'c', name: '' }]), 'schedule deleted — Morning digest, c still read from it: open EDIT TASK on each to take it out', 'several are named (an unnamed one by its id)');

// ---- the round trip: field -> patch -> the real store -> the form's read-back check ----
{
  const sched = { kind: 'interval', everyMs: 3600000, display: 'every 1h' };
  let jobs = cronStore.createJob([], { id: 'dig', name: 'Morning digest', prompt: 'p', schedule: sched, agentId: 'agent', contextFrom: ['up-a', 'up-c'], unattendedGrants: ['workbench'] }, { id: 'dig', now: 1 });
  const job = cronStore.getJob(jobs, 'dig');
  const field = Array.isArray(job.contextFrom) ? job.contextFrom.join(', ') : '';   // what openEdit puts in the field
  A.eq(field, 'up-a, up-c', 'the field opens on the routine\'s saved upstreams');
  const edit = H.contextEdit(job.contextFrom, 'up-c');
  const patch = {}; if (edit.changed) patch.contextFrom = edit.list;
  A.eq(cronStore.grantsRevokedByEdit(job, patch), [], 'the store keeps the grant for that edit');
  jobs = cronStore.updateJob(jobs, 'dig', patch, { now: 2 });
  const saved = cronStore.getJob(jobs, 'dig');
  // the form's read-back (savedAs in openEdit), lifted by source below
  const savedAs = (got, want) => Array.isArray(want) ? JSON.stringify((Array.isArray(got) ? got : []).map(String)) === JSON.stringify(want) : got === want;
  A.ok(Object.keys(patch).every(k => savedAs(saved[k], patch[k])), 'the form accepts what the station stored');
  A.eq(saved.contextFrom, ['up-c'], 'and the stale upstream is gone');
  A.eq(saved.unattendedGrants, ['workbench'], 'with the grant kept');
}

// ---- the form is wired to them ----
{
  const at = SRC.indexOf('    function openEdit(');
  const form = SRC.slice(at, SRC.indexOf('\n    }\n', at));
  A.ok(at > 0 && form.length > 1000, 'openEdit is found');
  A.ok(/data-edit-context>' \+ contextPicks\(job\.contextFrom, listedJobs, id\)/.test(form) && /from\.innerHTML = contextPicks\(/.test(SRC) && !/Schedule IDs/.test(SRC), 'EDIT and NEW SCHEDULE list the schedules by name');
  A.ok(/const shown = \{[^\n]*contextFrom: job\.contextFrom \|\| \[\] \};/.test(form) && /const ctx = contextEdit\(shown\.contextFrom, contextTicked\(contextEl\)\.join\(','\)\);/.test(form) && /if \(ctx\.changed\) patch\.contextFrom = ctx\.list;/.test(form), 'and sends contextFrom only when it changed');
  A.ok(/\('contextFrom' in patch && ctx\.adds\.length > 0\)/.test(form), 'only a NEW upstream asks the desk to keep the routine\'s permissions');
  A.ok(form.indexOf("const savedAs = (got, want) => Array.isArray(want) ? JSON.stringify((Array.isArray(got) ? got : []).map(String)) === JSON.stringify(want) : got === want;") > 0 &&
    /Object\.keys\(patch\)\.some\(k => !savedAs\(result\.job\[k\], patch\[k\]\)\)/.test(form), 'the read-back compares a list by its items');
  A.ok(/notify\(r\.ok \? deletedWithReaders\(readers\)/.test(SRC), 'the delete toast names the routines that still read from it');
}

A.report('routine-deps-edit.test');
