/* node test/schedule-words.test.js — A SCHEDULE IS WHAT WAS TYPED, OR A SENTENCE (12-24). "15.01.2027 09:00" was saved as tomorrow at 9, a one-time
   run told its next run in UTC beside "your time", "Just once" opened on a time already past and said two opposite things about it, and a
   one-shot changed to every day ran once more and switched itself off. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');
const S = require('./helpers/source.js');
const cron = require('../sidecar/cron.js'), store = require('../sidecar/cron-store.js');
const TZ = 'America/New_York', NOW = Date.parse('2026-12-24T21:30:00Z');   // Thursday 4:30 PM in New York
const read = (s, now) => cron.parseSchedule(s, now || NOW, { defaultTz: TZ });

for (const s of ['15.01.2027 09:00', '15 January 2027 at 9:00', '01/15/2027 9:00 AM', '15 jan 9am', 'Jan 15 at 9am', '2027-01-15',
  'day after tomorrow at 9am', '2 days from now at 9am', 'tomorrow at 9am PST', 'every day at 9am PST', '9:00 (New York)',
  'every january 15 at 9am', 'every monday in march at 9am'])
  A.eq(read(s), null, 'refused, never another day or hour: ' + s);
const once = s => { const r = read(s); return r && r.kind === 'once' ? new Date(r.runAt).toISOString() : r; };
for (const [s, at] of [['2027-01-15T09:00-05:00', '2027-01-15T14:00:00.000Z'], ['tomorrow at 9am', '2026-12-25T14:00:00.000Z'], ['once tomorrow morning at 9, please', '2026-12-25T14:00:00.000Z'],
  ['9am tomorrow', '2026-12-25T14:00:00.000Z'], ['at noon tomorrow', '2026-12-25T17:00:00.000Z'], ['tomorrow at 9:30 am local time', '2026-12-25T14:30:00.000Z'], ['later today at 5pm', '2026-12-24T22:00:00.000Z'],
  ['tonight at 8', '2026-12-25T01:00:00.000Z'], ['next tuesday at 3pm', '2026-12-29T20:00:00.000Z'], ['on wednesday afternoon at 3', '2026-12-30T20:00:00.000Z'], ['23:30', '2026-12-25T04:30:00.000Z'],
  ['2027-01-15 at 9am', '2027-01-15T14:00:00.000Z'], ['next week friday at 9am', '2027-01-01T14:00:00.000Z'], ['tomorrow 0900', '2026-12-25T14:00:00.000Z']])
  A.eq(once(s), at, 'still read: ' + s);

// the station's sentence and the next run, from its own functions
const ctx = vm.createContext({ cron, CRON_HOST_TZ: TZ, Intl, Error, String, Number, Date: Object.assign(function (...a) { return new Date(...a); }, { now: () => NOW }) });
vm.runInContext(S.sidecarFunctionSource('parseCronScheduleOr400') + '\n' + S.sidecarFunctionSource('cronPreviewOf'), ctx);
const preview = (s, tz) => ctx.cronPreviewOf(s, tz);
A.ok(/2027-01-15 09:00/.test(preview('15.01.2027 09:00').error), 'the refusal shows how a date is written');
A.ok(/Leave the time zone out: the time is read in Europe\/Berlin$/.test(preview('tomorrow at 9am PST', 'Europe/Berlin').error), 'and what to do about a time zone');
A.ok(!/time zone/.test(preview('15.01.2027 09:00').error), 'which is said only when one was typed');
A.eq([preview('today at 11:59pm').localNext[0], preview('today at 11:59pm').tz], ['Thu, Dec 24, 11:59 PM EST', TZ], 'a one-time run is told in the clock of the person');
A.ok(/GMT\+1$/.test(preview('tomorrow at 9am', 'Europe/Berlin').localNext[0]), 'who may sit in another zone: ' + preview('tomorrow at 9am', 'Europe/Berlin').localNext[0]);
A.ok(/2028/.test(preview('in 600d').localNext[0]) && !/2026/.test(preview('in 2h').localNext[0]), 'a far date names its year, a near one does not');
const agent = s => { try { ctx.parseCronScheduleOr400(s, NOW, undefined, true); return ''; } catch (e) { return e.message; } };
A.ok(/one weekday \("mondays at 10am"\)/.test(preview('every 2 weeks on monday').error) && !/Commander/.test(preview('every 2 weeks on monday').error), 'the person who types every other week is told what to type, not to tell the Commander');
A.ok(/tell the Commander which you chose$/.test(agent('every 2 weeks on monday')), 'the agent is still asked to say what it chose');
const past = preview('2026-12-24T09:00-05:00').error;
A.ok(/already passed\. Pick a later one/.test(past) && !/\d{4}-\d{2}-\d{2}T/.test(past), 'a time that passed is said once, without a machine date');

// Just once opens on a time that can come
const picker = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/schedpicker.js'), 'utf8');
A.ok(!/scheduler tick/.test(picker), 'the picker no longer promises a past time will run');
const opens = (nowH, nowM, h, m, mode, index) => { const date = { selectedIndex: index || 0 };
  const c = vm.createContext({ mode: mode || 'once', hour24: () => h, f: n => n === 'date' ? date : { value: String(m) }, parseInt, Date: function () { return { getHours: () => nowH, getMinutes: () => nowM }; } });
  vm.runInContext(A.fnBody(picker, 'function openOnce(') + ';openOnce()', c); return date.selectedIndex; };
A.eq([opens(16, 30, 9, 0), opens(8, 0, 9, 0), opens(9, 0, 9, 0), opens(16, 30, 9, 0, 'daily'), opens(16, 30, 9, 0, 'once', 4)], [1, 0, 1, 0, 4], '9:00 opens on tomorrow in the afternoon, on today in the morning; a day already picked stays');

// ONE QUESTION, ONE FORM (12-24): NEW SCHEDULE, RESCHEDULE, Work's Repeat and the Workflow panel ask when it runs with the same list, and "Every weekday" is in all four.
// The real picker runs on a small page for each place, with the options that place gives it.
{
  const { page, event } = require('./helpers/page-dom.js');
  const Ev = function (type) { return event(type, { bubbles: true }); };
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const calls = f => [...read(f).matchAll(/SchedPicker\.html\((\{[^}]*\})\)/g)].map(m => vm.runInNewContext('(' + m[1] + ')'));
  const places = calls('frontend/app/windows/routines.js').concat(calls('frontend/app/windows/workflows.js'), calls('frontend/app/workflowpanel.js'));
  A.eq(places.map(o => o.inputId || 'reschedule'), ['rt-sched', 'reschedule', 'wfw-time', 'trg-sched'], 'the four places that ask when');
  const lists = [];
  for (const opts of places) {
    const at = opts.inputId || 'reschedule', { document, window } = page();
    const g = vm.createContext({ document, window, U: require('../frontend/js/util.js'), CronHuman: require('../frontend/app/cronhuman.js'), Event: Ev, Intl, Date });
    vm.runInContext(picker, g);
    const host = document.createElement('div'); host.innerHTML = window.SchedPicker.html(opts); document.body.appendChild(host);
    const p = window.SchedPicker.mount(host, {}), list = host.querySelector('.sp-mode-select');
    if (!list) { A.ok(false, at + ' asks in another form'); continue; }
    const pick = v => { list.value = v; list.dispatchEvent(new Ev('change')); return p.value(); };
    lists.push([...host.querySelectorAll('.sp-mode-select option')].map(o => o.textContent));
    const saved = pick('weekdays');
    A.eq(saved, '0 9 * * 1,2,3,4,5', at + ': Every weekday is saved as the five days ticked by hand are');
    const job = store.createJob([], { name: 'x', prompt: 'x', schedule: cron.parseSchedule(saved, NOW, { defaultTz: TZ }), agentId: 'a' }, { now: NOW, id: 'j1', defaultTz: TZ })[0];
    A.eq(new Date(job.nextRunAt).toISOString(), '2026-12-25T14:00:00.000Z', at + ': and the station runs it on Friday at 9');
    p.set('cron ' + saved); A.eq([list.value, p.value()], ['weekdays', saved], at + ': opened again it says Every weekday');
    p.set('0 9 * * 1'); A.eq([list.value, p.value()], ['weekly', '0 9 * * 1'], at + ': one day is still Selected days');
    A.eq([pick('daily'), pick('monthly'), pick('interval')], ['0 9 * * *', '0 9 1 * *', 'every 2h'], at + ': every other choice saves what it did');
    p.set('*/7 3 * * 2'); A.eq([list.value, p.value()], ['advanced', '*/7 3 * * 2'], at + ': a hand-written time stays as written');
  }
  A.eq(lists[0], ['Every day', 'Every weekday', 'Selected days', 'Every month', 'Every few hours or minutes', 'Just once', 'Custom schedule'], 'the list');
  A.eq(lists.slice(1), [lists[0], lists[0], lists[0]], 'is the same in all four');
}

// A FAILED RUN IS SAID IN ONE WAY: RUN HISTORY prints the sentence the card prints, not the provider's own line
{
  const { functionSourceIn } = require('./helpers/source.js'), page = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/windows/routines.js'), 'utf8');
  const Friendly = require('../frontend/app/friendlyerror.js'), RunOutcome = require('../frontend/app/runoutcome.js');
  const { historyLine, failureWords } = new Function('esc', 'fmtRel', 'RunOutcome', 'Friendly', ['failedAs', 'endMark', 'failureWords', 'historyLine'].map(n => functionSourceIn(page, n)).filter(Boolean).join('\n')
    + '\nreturn { historyLine, failureWords };')(v => String(v == null ? '' : v), () => 'just now', RunOutcome, Friendly);
  const raw = 'NOVA failed: fetch failed (ENOTFOUND chatgpt.com)', line = historyLine({ runId: 'r', reason: 'error', status: 'error', error: raw });
  A.ok(line.includes(failureWords(raw)) && !/ENOTFOUND|fetch failed/.test(line), 'RUN HISTORY says what the card says: ' + line.replace(/<[^>]*>/g, ' '));
  // THE DELETE QUESTION: a schedule's and a goal's key ask in the same words, and red
  const css = fs.readFileSync(path.join(__dirname, '..', 'frontend/css/app-features.css'), 'utf8');
  for (const f of ['routines', 'loops']) A.ok(/act === 'remove'[\s\S]{0,120}classList\.add\('armed'\); btn\.textContent = 'SURE\? DELETE'/.test(fs.readFileSync(path.join(__dirname, '..', 'frontend/app/windows/' + f + '.js'), 'utf8')), f + ': the key asks SURE? and is armed');
  A.ok(/\.bb\.xs\.danger\.armed,/.test(css) && /\.bb\.xs\.danger, \.q-dismiss\)\.armed/.test(css), 'and the small red key has the fill every asked key has');
}

// once -> repeating and back
const make = s => store.createJob([], { name: 'x', prompt: 'x', schedule: read(s), agentId: 'a' }, { now: NOW, id: 'j1', defaultTz: TZ });
const change = (jobs, s, now) => store.updateJob(jobs, 'j1', { schedule: read(s, now) }, { now: now || NOW, defaultTz: TZ });
const ran = (jobs, now) => store.markRun(jobs, 'j1', { ok: true, status: 'ok', runId: 'r', reason: 'done' }, { now, defaultTz: TZ });
let jobs = change(make('in 2h'), 'every day at 9am');
A.eq(jobs[0].repeat, { times: null, completed: 0 }, 'a one-shot changed to every day has no limit left');
jobs = ran(jobs, NOW + 864e5);
A.eq([jobs[0].enabled, jobs[0].state, !!jobs[0].nextRunAt], [true, 'scheduled', true], 'and goes on after its first run');
jobs = change(ran(make('in 2h'), NOW + 72e5), 'every day at 9am', NOW + 8e6);
A.eq([jobs[0].enabled, jobs[0].state, jobs[0].repeat], [false, 'paused', { times: null, completed: 0 }], 'one that had finished is paused, not "finished its repeats", until it is enabled');
A.ok(store.resumeJob(jobs, 'j1', { now: NOW + 8e6, defaultTz: TZ })[0].enabled, 'and can be enabled');
jobs = ran(change(make('every day at 9am'), 'in 2h'), NOW + 72e5);
A.eq([jobs[0].enabled, jobs[0].state], [false, 'completed'], 'the other way round it runs exactly once');
jobs = store.updateJob(store.createJob([], { name: 'x', prompt: 'x', schedule: read('every 2h'), repeat: { times: 5 }, agentId: 'a' }, { now: NOW, id: 'j1' }), 'j1', { schedule: read('every 3h') }, { now: NOW });
A.eq(jobs[0].repeat.times, 5, 'a number of repeats somebody chose stays with a new repeating time');
A.report('schedule-words');
