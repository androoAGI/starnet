/* node test/briefing-frontend.test.js — the ONE briefing session (frontend/app/briefing.js): adopting it is
   idempotent + pinned + unread, chips only point at sessions that really exist, the return beats see
   ownsReturn(), and a delivered briefing opens the session unless the Commander is mid-something. */
'use strict';
const A = require('./_assert.js');

const sessions = new Map();
let active = 'general', opened = [], pinned = new Set(), unread = new Set();
global.Workstreams = {
  adopt: (o) => { if (!sessions.has(o.id)) sessions.set(o.id, Object.assign({ history: [] }, o)); return sessions.get(o.id); },
  get: (id) => sessions.get(id) || null,
  pin: (id) => { pinned.add(id); return true; },
  markUnread: (id) => { unread.add(id); return true; },
  activeId: () => active
};
global.App = { openWorkstream: (id) => { opened.push(id); active = id; }, refreshRail: () => {}, persist: () => {} };
let engaged = false, chips = null;
let loads = 0;
global.Chat = { isComposerEngaged: () => engaged, isBusy: () => false, choices: (items) => { chips = items; }, load: () => { loads++; } };
// minimal DOM: the COMMS log the standing link row is appended to
function fakeEl(tag) { return { tag, className: '', textContent: '', children: [], listeners: {}, parent: null,
  appendChild(c) { c.parent = this; this.children.push(c); return c; }, remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); },
  addEventListener(n, f) { this.listeners[n] = f; },
  setAttribute(n, v) { this[n] = v; },
  querySelector(sel) { const cls = sel.replace(/^./, ''); return this.children.find(c => String(c.className).split(' ').includes(cls)) || null; } }; }
const chatLog = fakeEl('div');
global.document = { getElementById: (id) => id === 'chat-log' ? chatLog : null, createElement: fakeEl, addEventListener() {}, visibilityState: 'visible' };
let deliverBody = null;
const reply = { delivered: true, at: 5000, agentId: 'agent', items: [
  { kind: 'build', title: 'Speedrun timer v2', open: 'workshop-b1' },
  { kind: 'routine', name: 'Daily AI news', latest: { open: 'cron-c2', failed: false } },
  { kind: 'routine', name: 'Inbox sweep', latest: { open: 'cron-gone', failed: true } },
  { kind: 'draft', title: 'idea' }
] };
global.fetch = async (url, opts) => {
  if (String(url).indexOf('/api/away/briefing/deliver') === 0) { deliverBody = JSON.parse(opts.body); return { ok: true, json: async () => reply }; }
  return { ok: true, json: async () => ({ last: { items: reply.items } }) };
};
const B = require('../frontend/app/briefing.js');
const composer = require('../sidecar/away-briefing.js');

// The same host-composed text is used after a reload, including old reports for
// which the navigation store has no items. Only quote the stored turn.
function timelineRow(content, fields, stream = 'briefing') {
  const d = fakeEl('div'), body = d.appendChild(fakeEl('span'));
  const named = new Set();
  d.classList = { add: n => named.add(n), toggle(n, set) { if (set) named.add(n); else named.delete(n); },
    remove: n => named.delete(n), contains: n => named.has(n) };
  const time = d.appendChild(fakeEl('span'));
  time.className = 'cmsg-ts'; time.textContent = 'Yesterday 2:24 PM';
  const who = d.appendChild(fakeEl('span')); who.className = 'who'; who.textContent = 'NOVA';
  const rendered = B.renderReport(stream, Object.assign({ content, role: 'assistant', kind: 'briefing' }, fields),
    { d, body }, (el, text) => { el.textContent = text; });
  const entry = body.querySelector('.away-entry');
  const count = entry && entry.querySelector('.away-foot').querySelector('.away-count');
  const query = d.querySelector.bind(d);
  d.querySelector = sel => sel === '.away-count' ? count : query(sel);
  return { d, body, entry, count, rendered };
}
{
  const title = '<img> checker';
  const lead = 'Adds qa/docs-drift.cjs, a dependency-free Node script that checks claims in PROJECT.md, CONVEYOR.md and README.md against the repo.';
  const report = summary => composer.compose({ since: 1000, now: 5000,
    builds: [{ runId: 'one', builtAt: 3000, title, summary }, { runId: 'old', builtAt: 500, title: 'Older' }],
    drafts: [{ title: 'A separate draft', at: 4000 }], focus: { title: 'CPU settings' } }).text;
  const src = report(lead + ' It prints any drift.');
  const current = timelineRow(src);
  A.ok(current.rendered && current.body.__proseSource === src, 'the Timeline keeps the entire original for Copy');
  A.eq(current.entry.querySelector('.away-when').querySelector('.away-time').textContent, 'Yesterday 2:24 PM', 'the existing, truthful clock is reused');
  A.eq(current.entry.querySelector('.away-title').textContent, title, 'untrusted titles are literal text');
  A.eq(current.entry.querySelector('.away-summary').textContent, lead, 'the build is readable in its own row');
  A.eq(current.entry.children.filter(n => n.className === 'away-section').map(n => n.textContent).join(','), 'Ideas drafted,Next up', 'other report sections survive');
  A.eq(current.count.textContent, '1 earlier build to review', 'older count is independent of the new build');
  const exact = 'Done. ' + 'z'.repeat(133) + '.';
  A.eq(timelineRow(report(exact)).entry.querySelector('.away-summary').textContent, exact, 'a complete new 140-character summary never loses its second sentence');
  const archived = src.replace('**“' + title + '”**', '“' + title + '”').replace(lead, lead + ' It prin.');
  const old = timelineRow(archived, { kind: undefined });
  A.eq(old.entry.querySelector('.away-summary').textContent, lead, 'a legacy report shows the complete sentence');
  A.eq(old.body.__proseSource, archived, 'legacy stored text is untouched');
  A.ok(!timelineRow(src, {}, 'general').rendered && !timelineRow(src, { role: 'user' }).rendered &&
    !timelineRow(src, { kind: 'chat' }).rendered && !timelineRow(src, { kind: undefined, sourceRunId: 'run' }).rendered &&
    !timelineRow(src.replace('**Ideas drafted**', '**Other news**')).rendered, 'ordinary replies and unknown report formats keep their normal renderer');
  const log = { querySelectorAll: sel => sel.endsWith('.away-report') ? [old.d, current.d] : [], querySelector: () => null };
  current.d.previousElementSibling = old.d;
  B.syncTimeline(log);
  A.ok(current.d.classList.contains('away-cont') && old.d.classList.contains('away-more') && old.count.hidden && !current.count.hidden, 'consecutive reports share one heading and an identical waiting count');
  current.d.previousElementSibling = { classList: { contains: () => false } };
  B.syncTimeline(log);
  A.ok(!current.d.classList.contains('away-cont') && !old.d.classList.contains('away-more') && !old.count.hidden, 'a reply splits the timeline and restores context');
}

(async () => {
  A.eq(B.ownsReturn(), false, 'before init the older return beats keep their job');
  B.init({ enabled: false });
  A.eq(B.ownsReturn(), false, 'the awakening (enabled:false) never briefs');

  B.init({ enabled: true, agentId: 'agent' });
  A.eq(B.ownsReturn(), true, 'live → the older return beats stand down');
  sessions.set('workshop-b1', { id: 'workshop-b1' });
  sessions.set('cron-c2', { id: 'cron-c2' });

  const j = await B.deliver('test');
  A.ok(j && j.delivered, 'deliver hands back the server answer');
  A.ok(typeof deliverBody.tzOffsetMin === 'number', 'deliver sends the local tz so times read local');
  const ws = sessions.get('briefing');
  A.ok(!!ws && ws.title === 'While you were away', 'ONE briefing session adopted with the plain title');
  A.ok(pinned.has('briefing') && unread.has('briefing'), 'briefing session is pinned and unread');
  A.eq(opened.join(','), 'briefing', 'not engaged → the briefing session opens itself');

  ws.title = 'Identify Daily Space Fact Job'; ws.titleAuto = true;   // a reply's auto-title pass renamed it
  const loadsBefore = loads; await B.deliver('again');
  A.eq(loads, loadsBefore + 1, 'briefing already on screen → re-synced in place (open would be a no-op)');
  A.ok(ws.title === 'While you were away' && ws.titleAuto === false, 'a machine re-title is repaired and the name locked');
  A.eq(Array.from(sessions.keys()).filter(k => k === 'briefing').length, 1, 'a second briefing lands in the SAME session (never a new row)');

  await B.presentFor('briefing');
  const row = chatLog.querySelector('.briefing-links');
  A.ok(!!row, 'opening the briefing renders the standing link row');
  A.eq(chips, null, 'it is NOT a one-shot Chat.choices prompt another beat could clear');
  A.eq(B.chipsFor(reply.items).map(c => c.value).join(','), 'workshop-b1,cron-c2', 'links only point at sessions that really exist (a deleted one stays gone)');
  const dg = B.chipsFor([{ kind: 'delegated', name: 'Launch planning', runs: 3, failed: 1, open: 'cron-c2' }, { kind: 'delegated', name: 'Gone', runs: 1, failed: 0, open: 'deleted-1' }]);
  A.eq(dg.map(c => c.label + '>' + c.value).join(','), '⚠ Launch planning>cron-c2', 'delegated work links to the conversation that asked for it (a failure flagged), never into a deleted one');
  A.ok(/review “Speedrun timer v2”/.test(row.children[0].textContent), 'build link says what it opens');
  const longTitle = 'Docs drift checker for the project guide and the complete CPU difficulty table';
  const review = B.chipsFor([{ kind: 'build', title: longTitle, open: 'workshop-b1' }]);
  A.eq(review[0].label, '⚒ review “' + longTitle + '”', 'review label wraps the entire briefing title, including the closing quote');
  opened = []; row.children[1].listeners.click();
  A.eq(opened.join(','), 'cron-c2', 'a link opens that item’s own session');
  active = 'briefing';
  await B.presentFor('briefing');
  A.eq(chatLog.children.filter(c => String(c.className).includes('briefing-links')).length, 1, 're-presenting replaces the row, never stacks a second');

  active = 'cron-c2'; const before = chatLog.children.length;
  await B.presentFor('cron-c2');
  A.eq(chatLog.children.length, before, 'other sessions get no briefing links');

  // mid-something → no focus jump; the unread pinned row is the whole signal
  active = 'general'; opened = []; engaged = true;
  await B.deliver('engaged');
  A.eq(opened.length, 0, 'engaged Commander → no focus jump');

  /* LIVE WALK 10-14: a reload made the briefing the active session and took the screen off the conversation whose
     worker approval was still waiting. A waiting ask outranks the report: the station's own count (a reloaded page may
     not have refiled the ask yet) or one this page holds keeps the Commander where they are. */
  engaged = false; active = 'ws-launch'; opened = [];
  reply.asksWaiting = 1;
  await B.deliver('boot');
  A.eq(opened.length, 0, 'an approval waiting on the station → the briefing stays an unread row, no focus jump');
  reply.asksWaiting = 0;
  global.Channels = { allPending: () => [{ wsId: 'ws-launch', p: { promptId: 'p1' } }] };
  await B.deliver('boot');
  A.eq(opened.length, 0, 'an ask this page holds → no focus jump');
  global.Channels = { allPending: () => [] };
  await B.deliver('boot');
  A.eq(opened.join(','), 'briefing', 'nothing waiting and nothing engaged → the briefing still opens itself on a real return');
  A.eq(deliverBody.minAwayMs, 30 * 60000, 'every delivery names the page\'s away threshold: a reload is not an absence');

  const originalFetch = global.fetch;
  let finish;
  B.reset(); B.init({ enabled: true });
  global.fetch = (url, opts) => opts.method === 'POST' ? originalFetch(url, opts) : new Promise(resolve => { finish = resolve; });
  const stale = B.presentFor('briefing');
  await B.deliver('return');
  await B.presentFor('briefing');
  finish({ ok: true, json: async () => ({ last: { items: [] } }) });
  await stale;
  await B.presentFor('briefing');
  A.ok(chatLog.querySelector('.briefing-links')?.children[0].textContent.includes('Speedrun timer v2'), 'a slow read cannot overwrite a newer delivery');
  global.fetch = originalFetch;
  sessions.delete('workshop-b1');
  await B.presentFor('briefing');
  A.eq(chatLog.querySelector('.briefing-links').children.length, 1, 'a missing workshop chat never gets an action');
  sessions.set('workshop-b1', { id: 'workshop-b1' });
  B.chatsReady();
  A.eq(chatLog.querySelector('.briefing-links').children.length, 2, 'delayed chat adoption restores the real review action without a reload');
  A.report('briefing-frontend');
})().catch(e => { console.error(e); process.exit(1); });
