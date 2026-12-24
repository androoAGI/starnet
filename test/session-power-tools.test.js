/* node test/session-power-tools.test.js — Wave 4A session search/export/recovery/bulk cleanup. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const W = require('../frontend/app/workstreams.js');

const DAY = 86400000;
const NOW = 200 * DAY;
const rows = [{ id: 'general', title: null, kind: 'chat', lane: 'active', createdAt: NOW, lastActiveAt: NOW, history: [] }];
for (let i = 1; i <= 50; i++) {
  rows.push({
    id: 's' + i,
    title: i === 17 ? 'Orchid launch notes' : 'Session ' + i,
    kind: 'chat', lane: i % 7 === 0 ? 'shipped' : 'active',
    createdAt: NOW - i * DAY, lastActiveAt: NOW - i * DAY,
    pinned: i === 49,
    history: i % 5 === 0 ? [] : [
      { role: 'user', content: i === 23 ? 'The body contains NEBULA-NEEDLE.' : 'Question ' + i },
      { role: 'assistant', content: 'Answer ' + i }
    ]
  });
}
W.init({ workstreams: rows, activeId: 's17', generalId: 'general' });

/* one surface searches all 50 title and transcript records */
A.eq(W.search('orchid').map(x => x.id), ['s17'], 'title search finds the known session');
A.eq(W.search('nebula-needle').map(x => x.id), ['s23'], 'body search finds the known transcript hit');
A.ok(W.search('answer').length === 40, 'search spans all seeded transcript bodies');
A.ok(!W.search('nebula-needle')[0].snippet.startsWith('Session 23'), 'body snippet does not repeat the separately rendered title');
const context = W.get('s23').history;
context.push({role: 'user', content: 'This introduction is deliberately long enough to clip before LUNA and her notes about the studio lighting, with more detail in the full chat.'});
const snippet = W.search('luna')[0].snippet;
A.ok(snippet.startsWith('…') && snippet.endsWith('…') && snippet.includes('LUNA'), 'a clipped transcript marks both cuts and keeps the match');
context.pop();
{
  const fake = ['sk', 'abcdefghijklmnopqrstuvwx'].join('-');
  const parent = W.get('s17'), child = W.get('s18'), saved = parent.title;
  parent.title = 'Orchid ' + fake;
  parent.history.push({ role: 'assistant', content: 'parent-only words' });
  child.history.push({ role: 'assistant', content: 'worker-only words' });
  const worker = child.worker, home = child.parentStreamId;
  child.worker = true; child.parentStreamId = parent.id;
  for (const [term, kind] of [['Orchid', 'title'], ['parent-only', 'transcript'], ['worker-only', 'delegated']]) {
    const hit = W.search(term)[0];
    A.eq([hit.id, hit.match, hit.title], ['s17', kind, 'Orchid [redacted]'], kind + ' result only returns the safe display title');
  }
  A.eq(W.search(fake), [], 'a hidden title fragment cannot be used as a search term');
  A.eq(parent.title, 'Orchid ' + fake, 'search leaves the saved title alone');
  parent.title = saved; child.worker = worker; child.parentStreamId = home;
  parent.history.pop(); child.history.pop();
}

/* export: visible dialogue only, obvious secrets scrubbed, hidden/system material absent */
const active = W.get('s17');
active.history.push(
  { role: 'system', content: 'HIDDEN-SYSTEM-SENTINEL' },
  { role: 'assistant', sys: true, content: 'LOCAL-MARKER-SENTINEL' },
  { role: 'user', content: 'token sk-abcdefghijklmnopqrstuvwxyz123456 and Bearer ABCDEFGHIJKLMNOPQRSTUV' },
  { role: 'assistant', content: 'safe visible answer' }
);
const json = W.exportConversation('s17', 'json', { exportedAt: 123 });
A.ok(json && json.mime === 'application/json', 'JSON export has an explicit MIME type');
A.ok(!/HIDDEN-SYSTEM|LOCAL-MARKER/.test(json.text), 'JSON excludes hidden system/local rows');
A.ok(!/sk-abcdefghijklmnopqrstuvwxyz|ABCDEFGHIJKLMNOPQRSTUV/.test(json.text), 'JSON scrubs obvious credential material');
A.ok(/\[redacted\]/.test(json.text), 'JSON visibly marks scrubbed values');
const parsed = JSON.parse(json.text);   // the importer (parseConversationExport) had no caller and was removed with the clear (turn identity commit 16)
A.eq(parsed.title, 'Orchid launch notes', 'JSON export carries its title');
A.ok(parsed.messages.some(m => m.content === 'safe visible answer'), 'JSON export carries visible dialogue');
A.ok(parsed.messages.every(m => m.role === 'user' || m.role === 'assistant'), 'the export contains dialogue roles only');
// the export reads the station's DISPLAY view when it has one: a row the station no longer shows (it quotes a deleted session) is not exported
const viaDisplay = W.exportConversation('s17', 'json', { exportedAt: 123, rows: [{ role: 'user', content: 'from the station' }, { role: 'assistant', content: 'a file chip', kind: 'deliverable' }, { role: 'assistant', content: 'station reply' }] });
A.eq(viaDisplay.doc.messages.map(m => m.content), ['from the station', 'station reply'], 'with the display rows of the station the export is those turns only (system-kind rows are not dialogue)');
// a search finds what the chat draws (0.17 list): never the instructions StarNet itself hands from step to step, or adds to a message
{
  const P = require('../frontend/app/pipeline.js'), G = require('../frontend/app/goalloop.js'), M = require('../frontend/app/turnmerge.js'), chat = W.get('s30'), was = chat.history.slice();
  const rows = [{ role: 'user', content: 'Write the harbor digest' }, { role: 'assistant', content: 'Three ships came in.' },
    { role: 'user', content: P.handoffPrompt('Write the harbor digest', 'nova', 'Three ships came in.', 1, 'Turn it into bullets with a mango emoji.') }, { role: 'assistant', content: 'Bullets: papaya.' },
    { role: 'user', content: 'Shared conversation context (quokka)' }, { role: 'user', content: 'What is this?\n\n[Attached file: walrus.txt]', typed: 'What is this?' },
    { role: 'user', content: G.continuationPrompt({ goal: 'sail to the reef', subgoals: [], status: 'active', turnsUsed: 1, maxTurns: 5 }) }, { role: 'user', from: 'nova', content: 'Check the kelp beds' }];
  chat.history.push(...rows);
  const drawn = M.shownRows(rows).map(r => (r.typed != null ? r.typed : r.content)).join('\n').toLowerCase(), finds = q => W.search(q).some(h => h.id === 's30');
  for (const [q, there] of [['harbor digest', true], ['ships came', true], ['papaya', true], ['kelp beds', true], ['what is this', true], ['sail to the reef', true],
    ['PIPELINE HANDOFF', false], ['mango', false], ['upstream stage', false], ['quokka', false], ['walrus', false], ['CONTINUING TOWARD YOUR STANDING', false]]) {
    A.eq([finds(q), drawn.includes(q.toLowerCase())], [there, there], '"' + q + '": ' + (there ? 'on screen, so found' : 'not on screen, so not found'));
  }
  chat.history.splice(0, chat.history.length, ...was);
}
// the key shapes a draft is held back for (workstreams.js KEY_RES) are hidden in an export and in a search preview too; a long hex still is
for (const key of ['gsk_', 'AIza', 'xai-', 'pplx-'].map(start => start + 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY3zA').concat('9f8e7d6c5b'.repeat(4))) {
  const words = 'zebra key ' + key + ' end';
  A.eq(W.exportConversation('s17', 'json', { rows: [{ role: 'user', content: words }] }).doc.messages[0].content, 'zebra key [redacted] end', key.slice(0, 5) + '… is hidden in an export');
  active.history.push({ role: 'user', content: words });
  const found = JSON.stringify(W.search('zebra key'));
  A.ok(found.includes('zebra key') && !found.includes(key), key.slice(0, 5) + '… is hidden in a search preview: ' + found.slice(0, 200));
  active.history.pop();
}
const quoted = W.exportConversation('s17', 'json', { exportedAt: 123 });
A.ok(quoted.doc.messages.length > 0, 'without display rows the page history is exported');
const md = W.exportConversation('s17', 'markdown', { exportedAt: 123 });
A.ok(md && md.mime === 'text/markdown' && /^# Orchid launch notes/m.test(md.text), 'Markdown export has heading and MIME');
A.ok(/## Commander[\s\S]*## Agent/.test(md.text), 'Markdown labels both visible speakers');
A.ok(!/HIDDEN-SYSTEM|LOCAL-MARKER/.test(md.text), 'Markdown excludes hidden/system rows too');

/* bulk preview is exact; pinned and General are protected; only previewed ids move; undo survives restart */
const preview = W.previewArchive({ empty: true, completed: true, olderThanMs: 30 * DAY }, { now: NOW });
A.ok(preview.ids.length > 0, 'bulk criteria produce a non-empty preview');
A.ok(!preview.ids.includes('general'), 'bulk preview always protects General');
A.ok(!preview.ids.includes('s49'), 'bulk preview protects pinned sessions by default');
const beforeArchived = Object.fromEntries(W.all().map(w => [w.id, !!w.archived]));
const result = W.archivePreview(preview, { at: 888 });
A.eq(result.ids, preview.ids, 'bulk archive affects the exact previewed id list');
for (const w of W.all()) {
  const shouldMove = preview.ids.includes(w.id);
  A.eq(!!w.archived, shouldMove ? true : beforeArchived[w.id], 'archive membership is exact for ' + w.id);
}
const bulkSave = JSON.parse(JSON.stringify(W.serialize()));
W.init(bulkSave);
A.ok(W.undoLast(), 'bulk recovery checkpoint survives serialize/restart');
for (const id of preview.ids) A.eq(!!W.get(id).archived, beforeArchived[id], 'bulk undo restores ' + id);

/* stale/tampered previews cannot cross the shown set */
const exact = W.previewArchive({ empty: true }, { now: NOW });
const forged = Object.assign({}, exact, { ids: exact.ids.concat('s23') });
A.eq(W.archivePreview(forged), null, 'a forged preview token is rejected without mutation');
A.eq(!!W.get('s23').archived, beforeArchived.s23, 'rejected forged preview cannot archive an unpreviewed session');

/* browser wiring (2026-07-17 window retirement): search lives ON the rail, export lives in the
   row ⋯ actions menu, and the SESSION TOOLS window is fully gone — no orphaned entry points. */
const app = fs.readFileSync(require.resolve('../frontend/app/app.js'), 'utf8');
const html = fs.readFileSync(require.resolve('../frontend/index.html'), 'utf8');
const sui = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');
A.ok(!/data-term="sessiontools"/.test(html) && !/ws-tools-park/.test(html), 'the SESSION TOOLS window entry and parked panel are fully removed');
A.ok(!/buildSessionTools|parkSessionTools|sessiontools:/.test(sui), 'stationui no longer builds a SESSION TOOLS window');
A.ok(!/ws-tools-btn/.test(html), 'rail head stays SESSIONS/PROJECTS + NEW only (no inline TOOLS button)');
A.ok(/Search agents, chat titles and transcripts[\s\S]*id="ws-search"/.test(html) && !/id="crew-search(?:-toggle)?"/.test(html),
  'one labelled Crew search covers agents, titles and transcripts');
{
  const vm = require('node:vm');
  const row = { hidden: false, classList: { toggle() {} } };
  const status = { closest: () => row, getAttribute: () => null };
  const input = {}, sessions = {}, results = { children: [], setAttribute() {}, set innerHTML(_) { this.children = []; }, appendChild(n) { this.children.push(n); } };
  const ctx = vm.createContext({
    present: [{ id: 'pilot', name: 'Orchid' }], runningAgents: new Map(), crewQuery: '',
    activity: () => '', agentLive: () => false, $: sel => sel === '#cs-pilot' ? status : null,
    railView: 'sessions', railAgentFilter: null, Workstreams: W, agents: new Map([['agent', { name: 'NOVA' }], ['pilot', { name: 'Orchid' }]]),
    el: id => ({ 'ws-search': input, 'workstreams': sessions, 'ws-search-results': results })[id],
    document: { createElement: () => ({ dataset: {}, append() {} }) }
  });
  vm.runInContext(A.fnBody(sui, 'function crewTick()') + '\n' + A.fnBody(sui, 'function filterCrew(') +
    '\nconst StationUI = { filterCrew };\n' + A.fnBody(app, 'function railHasAgent(') + '\n' + A.fnBody(app, 'function renderSessionSearch()'), ctx);
  const find = value => {
    input.value = value;
    vm.runInContext('renderSessionSearch()', ctx);
    return [row.hidden, sessions.hidden, results.children.map(n => n.dataset.id || n.textContent)];
  };
  A.eq(find(' OrCHid '), [false, true, ['s17']], 'a name and title can match the same query');
  A.eq(find('pilot'), [false, true, []], 'agent ID alone matches without a false empty message');
  A.eq(find('nebula-needle'), [true, true, ['s23']], 'transcript-only match hides unrelated agents');
  A.eq(find('no-such-match'), [true, true, ['No agents or chats found.']], 'one empty state covers both sources');
  const saved = W.get('s23').history;
  W.setHistory('s23', [{ $ref: 'e' }]);
  const partial = 'Some chat history hasn’t loaded yet.';
  A.eq(find('nebula-needle'), [true, true, [partial]], 'unread chat history prevents a false no-match result');
  A.eq(find('Orchid'), [false, true, ['s17', partial]], 'known matches stay available while other chats load');
  // a long chat has only its newest messages here: a word said before them is not found, and the line says where it was not looked for
  W.hydrate('s23', saved);
  W.setHistory('s23', [{ role: 'system', truncated: true, content: '…' }].concat(saved));
  const newest = 'Only the newest messages of long chats are searched.';
  A.eq(find('no-such-match'), [true, true, ['No agents or chats found. ' + newest]], 'nothing found: it says what was not searched');
  A.eq(find('Orchid'), [false, true, ['s17', newest]], 'something else found: the long chat may still have it');
  A.eq(find('nebula-needle'), [true, true, ['s23']], 'found in the long chat itself: nothing more to say');
  W.setHistory('s23', [{ $ref: 'e' }]);
  // The real rooms (roomscope.js). Orchid and every chat of the Overseer's belong to HOME; CODE LAB is empty.
  const station = require('../frontend/app/worldmodel.js').create(), home = station.spawnRoomId(), rooms = require('../frontend/app/roomscope.js');
  station.placeHallway({ rect: { x1: 18, y1: 4, x2: 20, y2: 6 } });
  const lab = station.addRoom({ kind: 'lab', name: 'Code Lab', rect: { x1: 21, y1: 0, x2: 34, y2: 10 } }).id;
  station.assignDesk(station.addProp({ t: 'desk', x: 8, y: 2 }).id, 'pilot');
  rooms.init({ station: () => station, agentIds: () => ['agent', 'pilot'], getAgentFilter: () => ctx.railAgentFilter, clearAgentFilter() { ctx.railAgentFilter = null; } });
  const limit = (room, agent = null) => { rooms.setRoom(room, { pan: false }); ctx.railAgentFilter = agent; }, none = line => [true, true, [line]];
  ctx.RoomScope = rooms;
  limit(lab);
  A.eq(find('nebula-needle'), none('No agents or chats found in CODE LAB.'), 'unread history outside this room has no effect, and the line names the room');
  A.eq(find('Orchid'), none('No agents or chats found in CODE LAB.'), 'an agent who sits in another room is not said to be missing from the station');
  W.hydrate('s23', saved);
  limit(null);
  A.eq(find('no-such-match'), none('No agents or chats found.'), 'with all rooms showing nothing limits the search, and the words stay as they were');
  // A chosen agent limits the chats and never the agents.
  limit(null, 'pilot');
  A.eq([find('no-such-match'), find('Orchid')], [none('No agents or Orchid chats found.'), [false, true, []]], 'a chosen agent: the line says whose chats were searched');
  limit(home, 'pilot');
  A.eq(find('nebula-needle'), none('No agents or Orchid chats found in ' + station.rooms().find(r => r.id === home).name.toUpperCase() + '.'), 'a room and an agent in it limit the chats together');
  // The Overseer's chats are searched on the whole station, whatever the room: the line must not say "in CODE LAB" about them.
  limit(lab, 'agent');
  A.eq([find('nebula-needle'), find('Orchid notes')], [[true, true, ['s23']], none('No agents in CODE LAB and no NOVA chats found.')], 'the room limits the agents, and only the agents, once the Overseer is chosen');
  rooms._reset(); ctx.railAgentFilter = null;
  delete ctx.RoomScope;
  A.eq(find('nebula-needle'), [true, true, ['s23']], 'loaded history completes the same search');
  A.eq(find(' '), [false, false, []], 'clearing restores the roster and sessions');
}
A.ok(/sessions\.hidden = railView !== 'sessions' \|\| !!q/.test(app), 'an active search replaces ordinary session rows instead of leaving unrelated rows visible below the results');
A.ok(/input\.value = ''; renderSessionSearch\(\)/.test(app), 'opening a search hit clears search mode and restores the ordinary session rail');
A.ok(/searchActive = view === 'sessions' && !!\(search && search\.value\.trim\(\)\)/.test(app)
  && /set\('workstreams', pan\.sessionsList && !searchActive\)/.test(app), 'returning from PROJECTS preserves an active search instead of revealing unfiltered session rows');
A.ok(/set\('ws-rail-search', pan\.sessionsList\)/.test(app), 'the PROJECTS view hides rail search along with the sessions list');
A.ok(/item\('export-md', 'Export \.md'/.test(app) && /item\('export-json', 'Export \.json'/.test(app), 'both export formats live in the row actions menu');
A.ok(/exportSession\(id, 'markdown'\)/.test(app) && /exportSession\(id, 'json'\)/.test(app), 'menu export acts on the exact row session, never an implicit active one');
A.ok(/role', 'listbox'/.test(app) && /role="option" aria-selected=/.test(app),
  'the session rail exposes one named composite with selectable options');
A.ok(/w\.id === railFocusId \? '0' : '-1'/.test(app) && /let railFocusId = null/.test(app),
  'session rows use a roving tabindex instead of adding every session to the global Tab order');
A.ok(/<button class="ws-kebab" tabindex="-1" aria-label="Chat options"/.test(app),
  'the pointer-only kebab stays out of the tab order so the rail has one keyboard stop');
A.ok(/e\.key === 'ArrowDown'[\s\S]{0,500}e\.key === 'ArrowUp'[\s\S]{0,500}e\.key === 'Home'[\s\S]{0,500}e\.key === 'End'[\s\S]{0,700}target\.focus\(\)/.test(app),
  'arrow, Home and End move the roving focus without opening sessions');
A.ok(/e\.key === 'Enter'[\s\S]{0,150}switchWorkstream\(id\)[\s\S]{0,1500}e\.key === 'F10'[\s\S]{0,300}openWsMenu\(id, r\.left, r\.bottom \+ 2, li\)/.test(app),
  'session options still open with Enter or Space and expose actions with Shift+F10');
A.ok(/restoreFocus[\s\S]{0,2600}target\.focus\(\{ preventScroll: true \}\)/.test(app),
  'a rail re-render restores focus to the same roving session row');
A.ok(/openWsMenu\(id, r\.left, r\.bottom \+ 2, keb\)/.test(app),
  'session actions pass their keyboard-focus origin into the menu');
A.ok(/menu\.querySelector\('\.ws-menu-item'\)\.focus\(\)/.test(app),
  'opening the session menu transfers focus to its first action');
A.ok(/onWsMenuKey\(e\) { rowMenuKey\(e, wsMenuEl, closeWsMenu\); }/.test(app) && /e\.key === 'Escape'[\s\S]{0,100}close\(true\)/.test(app),
  'Escape closes the session menu and returns focus to its trigger');
A.ok(/sessionUndo:\s*saved\.sessionUndo/.test(app), 'the durable recovery checkpoint is still hydrated on restart');
A.ok(/U\.saveFile\(/.test(A.fnBody(app, 'function sessionDownload('))
  && /URL\.revokeObjectURL/.test(fs.readFileSync(path.join(__dirname, '../frontend/js/util.js'), 'utf8')),
  'session exports use the shared download owner, which releases its object URL');

/* A LONG CHAT EXPORTS WHOLE (0.17 sweep B9): GET /api/transcript answers at most 500 rows, whatever limit is asked, and the file
   was those 500 without a word. The real export handler over a station of 1,300 rows: */
(async () => {
  const total = 1300, turns = Array.from({ length: total }, (_, i) => ({ rowId: i + 1, role: i % 2 ? 'assistant' : 'user', content: 'line ' + (i + 1) + '.' }));
  const run = async (id, format, over = {}) => {
    const files = [], notes = [], asked = [];
    const get = async url => {
      asked.push(url); if (over.fail && over.fail(url)) throw new Error('offline');
      const q = new URL(url, 'http://x').searchParams, limit = Math.min(500, Number(q.get('limit')));
      if (over.old || !q.has('after')) return { turns: (over.turns || turns).slice(-limit) };
      const left = (over.turns || turns).filter(t => t.rowId > Number(q.get('after'))), page = left.slice(0, limit);
      return { turns: page, cursor: { last: page.length ? page[page.length - 1].rowId : Number(q.get('after')), count: page.length, more: left.length > limit } };
    };
    const deps = { Workstreams: W, Harness: { api: { get } }, U: { saveFile: async f => { files.push(f); return { ok: true, line: 'saved' }; } }, SFX: { click() {}, bad() {} }, Chat: {},
      StationUI: { notify: line => notes.push(line) }, GroupChat: over.GroupChat };
    await new Function(...Object.keys(deps), A.fnBody(app, 'function sessionDownload(') + '\n' + A.fnBody(app, 'async function exportSession(') + '\nreturn exportSession;')(...Object.values(deps))(id, format);
    return { text: files.length ? files[0].text : null, notes, asked };
  };
  const whole = await run('s17', 'json'), got = JSON.parse(whole.text);
  A.eq([got.messages.length, got.messages[0].content, got.messages[total - 1].content], [total, 'line 1.', 'line 1300.'], 'all 1,300 messages, first to last, each once');
  A.eq([got.complete, new Set(got.messages.map(m => m.content)).size], [undefined, total], 'a whole file makes no remark');
  const short = await run('s17', 'json', { turns: turns.slice(0, 40) });
  A.eq([JSON.parse(short.text).messages.length, short.asked.length <= 2], [40, true], 'a short chat costs one more small read at most');
  const cut = o => /This file holds the last 500 messages[^\n]*could not be read/.test(o.text);
  const lost = await run('s17', 'markdown', { fail: url => /after=/.test(url) });
  A.ok(cut(lost) && /line 1300\./.test(lost.text) && !/line 800\./.test(lost.text), 'earlier messages that could not be read: the file says plainly that it is not whole');
  A.eq(JSON.parse((await run('s17', 'json', { fail: url => /after=[1-9]/.test(url) })).text).complete, false, 'and so does the .json');
  A.ok(cut(await run('s17', 'markdown', { old: true })), 'a station that cannot page says the same');
  W.get('s18').conversationMode = 'group';
  const group = await run('s18', 'markdown', { GroupChat: { exportBundle: async (id, format) => ({ text: id + ' as ' + format, filename: 'g.md', mime: 'text/markdown' }) } });
  A.eq([group.text, group.asked], ['s18 as markdown', []], 'a group is written from its own record (group-page.test.js), never from the station\'s transcript of its agents');
  const gone = await run('s18', 'markdown', { GroupChat: { exportBundle: async () => { throw new Error('offline'); } } });
  A.eq([gone.text, gone.notes[0]], [null, 'conversation history could not be restored'], 'a group that cannot be read writes no file, and says so');
  A.report('session-power-tools.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
