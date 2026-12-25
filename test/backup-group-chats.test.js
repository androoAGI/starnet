'use strict';
/* node test/backup-group-chats.test.js — r7page-4 (12-24): EXPORT AGENT, then RESTORE BACKUP on a station that does not know the group, left the
   group chat as a shell that never opened ("Loading this chat…"), and no line said a word. The file holds the page's copy of its messages: they
   come back as an ordinary chat, each agent's words under its name. A group the station has is never touched; a station that cannot be asked
   changes nothing and the answer says so. */
const fs = require('node:fs'), path = require('node:path');
const A = require('./_assert.js');
const values = new Map();
global.localStorage = { get length() { return values.size; }, key: i => [...values.keys()][i] || null, getItem: k => (values.has(k) ? values.get(k) : null), setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
global.FileReader = class { readAsText(t) { Promise.resolve().then(() => { this.result = t; this.onload(); }); } };
let groups = [], down = false;
global.Harness = { api: { get: async p => { if (down) throw new Error('http 503'); A.eq(p, '/api/groups', 'only the list of groups is asked for'); return { ok: true, result: { groups } }; }, post: async () => ({ ok: true, j: { ok: true, added: 0 } }), why: () => '' } };
const Backup = require('../frontend/app/backup.js');
const chat = (id, more) => Object.assign({ id, title: 'T ' + id, agentId: 'agent', kind: 'chat', conversationMode: 'direct', lane: 'active', createdAt: 5, lastActiveAt: 9, lastReadAt: 9, history: [{ role: 'user', content: 'hello', ts: 5 }] }, more);
const save = JSON.stringify({ schema: 'starnet.save', version: 7, updatedAt: 1, agent: { id: 'agent', name: 'NOVA' }, agents: [{ id: 'agent', name: 'NOVA' }, { id: 'atlas', name: 'ATLAS' }, { id: 'rhea', name: 'RHEA' }], activeId: 'ws_tax', generalId: 'ws_general',
  workstreams: [chat('ws_general'), chat('ws_tax', { title: 'Tax folder', agentId: 'atlas', conversationMode: 'group', history: [
    { role: 'system', truncated: true, content: '… earlier messages are stored on the station' }, { role: 'user', content: 'Clean it.', ts: 6 },
    { role: 'assistant', agentId: 'atlas', content: 'It is clean.', ts: 7 }, { role: 'assistant', agentId: 'rhea', content: 'I looked too.', ts: 8 }] }), chat('ws_last')] });
const file = JSON.stringify({ schema: Backup.SCHEMA, version: Backup.VERSION, agentName: 'NOVA', store: { 'starnet.save': save } });
const restored = () => JSON.parse(values.get('starnet.save')), before = JSON.parse(save);
(async () => {
  // the export says it beforehand, and only when there are groups
  let line = '';
  global.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } }; global.URL.createObjectURL = () => 'blob:x'; global.URL.revokeObjectURL = () => {};
  values.set('starnet.save', save); let r = await Backup.exportAll(); line = r.groupsNote || '';
  A.ok(r.ok && /1 group chat: on another station it comes back as an ordinary chat/.test(line) && /RECOVERY BUNDLE/.test(line), 'the export names the group chat and where a full copy is made: ' + line);
  values.set('starnet.save', JSON.stringify(Object.assign({}, before, { workstreams: [chat('ws_general')], activeId: 'ws_general' }))); r = await Backup.exportAll();
  A.eq([r.ok, r.groupsNote], [true, ''], 'no group chats: not a word about them');

  // a station that does not know the group
  values.clear(); r = await Backup.importFile(file);
  let ws = restored().workstreams, tax = ws.find(w => w.id === 'ws_tax');
  A.ok(r.ok && /1 group chat came back as an ordinary chat/.test(r.groupsNote || ''), 'the answer names it: ' + r.groupsNote);
  A.eq(tax.conversationMode, 'direct', 'it is an ordinary chat, which opens');
  A.eq(tax.history.map(m => m.content), ['… earlier messages of this group chat are not in the backup', 'Clean it.', 'It is clean.', '**RHEA:** I looked too.'], 'every message is there; the other agent keeps its name in front, the lead does not need one');
  const plain = w => { const { conversationMode, history, ...rest } = w; return Object.assign(rest, { times: history.map(m => [m.role, m.agentId, m.ts]) }); };
  A.eq(ws.map(plain), before.workstreams.map(plain), 'title, lead, times and the order of the chats are as they were');
  A.eq([ws[0], ws[2]], [before.workstreams[0], before.workstreams[2]], 'the other chats are untouched');
  const once = JSON.stringify(ws); r = await Backup.importFile(file);
  A.eq(JSON.stringify(restored().workstreams), once, 'the same file restored twice doubles nothing, neither chats nor names');
  const again = JSON.stringify({ schema: Backup.SCHEMA, version: Backup.VERSION, store: { 'starnet.save': values.get('starnet.save') } }); r = await Backup.importFile(again);
  A.eq([JSON.stringify(restored().workstreams), r.groupsNote], [once, ''], 'a backup of the restored station restores as it is');

  // a station that has it, and one that cannot be asked
  groups = [{ id: 'ws_tax' }]; r = await Backup.importFile(file);
  A.eq([restored().workstreams, r.groupsNote], [before.workstreams, ''], 'a group the station has is never touched');
  groups = []; down = true; r = await Backup.importFile(file);
  A.eq(restored().workstreams, before.workstreams, 'a station that cannot be asked: nothing is changed');
  A.ok(r.ok && /did not say which groups it has/.test(r.groupsNote || '') && /1 group chat /.test(r.groupsNote), 'and the answer says so: ' + r.groupsNote);

  const app = fs.readFileSync(path.join(__dirname, '../frontend/app/app.js'), 'utf8');
  A.eq((app.match(/\(r\.groupsNote \|\| ''\)/g) || []).length, 2, 'both lines of the first page carry the words');
  A.ok(/reentry\(\); \} finally \{[^\n]*if \(r\.groupsNote && el\('screen-game'\)[^\n]*StationUI\.notify\(r\.groupsNote\.slice\(2\), 'info', undefined, \{ kind: 'result' \}\)/.test(app), 'a restore that goes straight into the station says it there: the line of the first page is gone by then');
  const gone = fs.readFileSync(path.join(__dirname, '../frontend/app/group-chat.js'), 'utf8').split('\n').find(l => /goneGen = gen;/.test(l)) || '';
  A.ok(/\.gc-empty'\)\?\.remove\(\)/.test(gone), 'a group that is gone no longer stands at "Loading this chat…"');
  A.report('backup-group-chats');
})().catch(e => { console.error(e); process.exit(1); });
