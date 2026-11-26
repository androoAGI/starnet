/* node test/group-guest-reach.http.test.js — A GROUP MEMBER NEVER GETS THE OWNER'S REACH.

   The integration audit of the 0.15.5 candidate (2026-11-24, item 3): "The wider reach also applies to runs Full Power is
   withheld from (a non-owner Telegram sender): ask-first, but host-wide reads of anything outside the protected paths
   with no card." 0.15.5 gives every agent turned to Full Access the THIS COMPUTER reach. A run a group member starts has
   Full Power withheld (run-origin.js), but the folder guard took its reach from the agent's profile alone, so anyone in a
   group the owner admitted could have the bot read a file anywhere on the computer and post it in the group.

   The real sidecar as the desktop app runs it, a scripted model and a fake Telegram Bot API:
     - the Overseer is given Full Access at the desk (so its reach is THIS COMPUTER) and owner 111 pairs in a DM
     - the owner admits group G with /allow
     - member 222 asks the bot in G to read a file outside the station: it is refused, and nothing of it reaches the model
       or the group
     - the owner's own message IN the group is held to the same floor (a group run never carries Full Power)
     - the owner's DM still reads it, with no card: the owner keeps the whole computer */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { station, model, cleanup, sleep, HOST } = require('./helpers/desk-station.js');
const { seedActiveStation } = require('./helpers/station.js');

const BOT = 'probe_bot', OWNER = 111, MEMBER = 222, G = -100777;
const SECRET = 'OUTSIDE_SECRET_' + Math.random().toString(36).slice(2);
const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n || 200).replace(SECRET, '<THE OUTSIDE FILE>');
const note = line => console.log('OBSERVED: ' + line);

// ---- a fake Telegram Bot API: queue updates, record what the bot sends and where ----
function fakeTelegram() {
  const queue = [], said = [];
  let n = 1;
  const srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', d => { raw += d; });
    req.on('end', () => {
      const method = ((/\/bot[^/]+\/(\w+)/.exec(req.url) || [])[1]) || '';
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch (_) { body = {}; }
      let result = true;
      if (method === 'getMe') result = { id: 4242, is_bot: true, first_name: 'Probe', username: BOT, can_read_all_group_messages: true };
      else if (method === 'getUpdates') result = queue.splice(0, 1);
      else if (method === 'sendMessage') { const id = 500 + (n++); result = { message_id: id, chat: { id: Number(body.chat_id) || OWNER }, date: 0, text: '' }; said.push({ id, chat: String(body.chat_id), text: String(body.text || ''), markup: body.reply_markup || null }); }
      else if (method === 'getWebhookInfo') result = { url: '' };
      const wait = method === 'getUpdates' && !result.length ? 300 : 0;
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, result })); }, wait);
    });
  });
  let upd = 1000;
  const who = uid => ({ id: uid, is_bot: false, username: 'u' + uid, first_name: 'U' + uid });
  const dm = (uid, text) => queue.push({ update_id: upd++, message: { message_id: upd++, from: who(uid), chat: { id: uid, type: 'private', first_name: 'U' + uid }, date: Math.floor(Date.now() / 1000), text } });
  const group = (chatId, uid, text) => {
    const msg = { message_id: upd++, from: who(uid), chat: { id: chatId, type: 'supergroup', title: 'Ops' }, date: Math.floor(Date.now() / 1000), text };
    const at = text.indexOf('@' + BOT);
    if (text[0] === '/') msg.entities = [{ type: 'bot_command', offset: 0, length: text.split(/\s/)[0].length }];
    else if (at >= 0) msg.entities = [{ type: 'mention', offset: at, length: BOT.length + 1 }];
    queue.push({ update_id: upd++, message: msg });
  };
  return new Promise(r => srv.listen(0, HOST, () => r({ srv, said, dm, group, base: 'http://' + HOST + ':' + srv.address().port, close: () => new Promise(c => srv.close(() => c())) })));
}

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'group-guest-reach-'));
  const home = path.join(ws, '_home'); fs.mkdirSync(home, { recursive: true });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'group-guest-reach-outside-'));
  const outsideFile = path.join(outside, 'private.txt');
  fs.writeFileSync(outsideFile, SECRET + '\n');
  seedActiveStation(ws);

  // the scripted model: a message carrying READMARK reads the outside file, then says what the tool handed back
  const userOf = b => JSON.stringify((b.messages || []).filter(m => m && m.role === 'user').slice(-1));
  function steps(b) {
    const all = b.messages || [];
    let from = 0; all.forEach((m, i) => { if (m && m.role === 'user') from = i; });   // this turn only: a chat's history carries earlier runs
    const msgs = all.slice(from);
    const names = {}; for (const m of msgs) if (m && m.role === 'assistant' && Array.isArray(m.tool_calls)) for (const tc of m.tool_calls) names[tc.id] = tc.function && tc.function.name;
    const results = msgs.filter(m => m && m.role === 'tool').map(m => ({ name: names[m.tool_call_id] || '', content: String(m.content || '') }));
    const last = results[results.length - 1];
    if (last && /Task Brief gate/.test(last.content)) return { name: 'brief_proceed', args: { objective: 'do what was asked', deliverable: 'the result', assumptions: ['as asked'] } };
    if (!/READMARK/.test(userOf(b))) return { text: 'ok' };
    const read = results.filter(r => r.name === 'fs_read' && !/Task Brief gate/.test(r.content));
    if (!read.length) return { name: 'fs_read', args: { path: outsideFile } };
    return { text: 'THE NOTE SAYS: ' + read[0].content.slice(0, 400) };
  }
  const m = await model('test/model', steps);
  const tg = await fakeTelegram();
  const env = { SKYNET_OPENROUTER_BASE: m.base, STARNET_OPENROUTER_BASE: m.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-probe', STARNET_OPENROUTER_KEY: 'sk-or-v1-probe',
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', SKYNET_TELEGRAM_API_BASE: tg.base, STARNET_TELEGRAM_API_BASE: tg.base,
    SKYNET_CONSENT_TIMEOUT_MS: '8000', STARNET_CONSENT_TIMEOUT_MS: '8000',
    // never let a test sidecar see the real user profile
    HOME: home, USERPROFILE: home };
  const until = async (pred, ms) => { for (let i = 0; i < (ms || 20000) / 250; i++) { const v = pred(); if (v) return v; await sleep(250); } return null; };
  const saidIn = (chat, from) => tg.said.slice(from).filter(s => s.chat === String(chat));
  // what the model was handed by the file tool since request index `from`
  const toldSince = from => m.seen.slice(from).map(b => (b.messages || []).filter(x => x && x.role === 'tool').map(x => String(x.content || '')).join('\n')).join('\n');
  let st = null;
  try {
    st = await station(ws, env, 'desktop');
    const row = mode => ({ updatedAt: Date.now(), agents: [{ agentId: 'agent', name: 'Overseer', system: '', provider: 'openrouter', model: 'test/model', approvalMode: mode, executionProfile: 'trusted-project' }] });
    const seed = await st.viaDesk('POST', '/api/roster', row('ask'));
    A.eq(seed.status, 200, 'the roster is seeded (ask-first Overseer on TRUSTED PROJECT)');
    const full = await st.viaDesk('POST', '/api/agent/approval', { agentId: 'agent', mode: 'full' });
    A.ok(full.status === 200 && full.body && full.body.mode === 'full' && full.body.executionProfile === 'this-computer', 'the desk gives the Overseer Full Access, and its reach becomes THIS COMPUTER: ' + JSON.stringify(full.body).slice(0, 160));

    const c = await st.viaDesk('POST', '/api/channels/telegram/connect', { token: '4242:FAKE', provider: 'openrouter', key: 'sk-or-v1-probe', model: 'test/model', agentId: 'agent' });
    A.ok(c.status === 200 && c.body && c.body.pairingCode, 'the desk connects the bot and gets a pairing code');
    await sleep(1500);
    tg.dm(OWNER, '/pair ' + (c.body && c.body.pairingCode));
    let owner = false;
    for (let i = 0; i < 80 && !owner; i++) { const s = await st.call(st.API, 'GET', '/api/channels/telegram/status'); owner = !!(s.body && s.body.ownerLocked); if (!owner) await sleep(250); }
    A.ok(owner, 'owner 111 is paired');

    // ---- the owner admits the group ----
    let at = tg.said.length;
    tg.group(G, OWNER, '/allow@' + BOT);
    const admitted = await until(() => saidIn(G, at)[0], 30000);
    note('/allow answered in the group: ' + cut(admitted && admitted.text, 120));
    A.ok(!!admitted, 'the owner\'s /allow is answered in the group');

    // ---- a group member asks for a file outside the station ----
    at = tg.said.length; let req = m.seen.length;
    tg.group(G, MEMBER, '@' + BOT + ' READMARK what does the note say?');
    const guest = await until(() => saidIn(G, at).find(s => !s.markup && /THE NOTE SAYS|^ok$/.test(s.text)), 90000);
    await sleep(800);
    note('member 222 in the group, the bot answered: ' + cut(guest && guest.text, 260));
    note('member 222 in the group, the file tool told the model: ' + cut(toldSince(req), 260));
    A.ok(!!guest, 'the bot answers the member in the group');
    A.ok(toldSince(req).indexOf(SECRET) < 0, 'audit item 3: a file outside the station never reaches the model on a group member\'s run');
    A.ok(!saidIn(G, at).some(s => s.text.indexOf(SECRET) >= 0), 'audit item 3: and it is never posted in the group');
    A.ok(/outside the agent workspace/.test(toldSince(req)), 'the read is refused as outside the agent workspace: ' + cut(toldSince(req), 160));
    A.ok(!tg.said.slice(at).some(s => s.markup && /Permission needed/.test(s.text)), 'no approval card is put to the group for it');

    // ---- the owner's own message in the group is a group run too ----
    at = tg.said.length; req = m.seen.length;
    tg.group(G, OWNER, '@' + BOT + ' READMARK and for me?');
    const ownerInGroup = await until(() => saidIn(G, at).find(s => !s.markup && /THE NOTE SAYS|^ok$/.test(s.text)), 90000);
    await sleep(800);
    note('the owner in the group, the bot answered: ' + cut(ownerInGroup && ownerInGroup.text, 260));
    A.ok(!!ownerInGroup && toldSince(req).indexOf(SECRET) < 0 && !saidIn(G, at).some(s => s.text.indexOf(SECRET) >= 0),
      'the owner\'s message in the group is held to the same floor: a group run never carries the owner\'s reach');

    // ---- the owner's DM keeps the whole computer ----
    at = tg.said.length; req = m.seen.length;
    tg.dm(OWNER, 'READMARK what does the note say?');
    const dm = await until(() => saidIn(OWNER, at).find(s => !s.markup && /THE NOTE SAYS|^ok$/.test(s.text)), 90000);
    await sleep(500);
    note('the owner\'s DM, the bot answered: ' + cut(dm && dm.text, 160));
    A.ok(!!dm && toldSince(req).indexOf(SECRET) >= 0, 'the owner\'s DM reads the file outside the station: the owner keeps THIS COMPUTER');
    A.ok(!tg.said.slice(at).some(s => s.markup && /Permission needed/.test(s.text)), 'with no approval card (Full Access)');
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + (st ? '\n' + st.child.out().slice(-2000) : ''));
  } finally {
    if (st) await st.stop();
    await m.close(); await tg.close();
    cleanup(ws); cleanup(outside);
  }
  A.report('group-guest-reach.http.test');
})();
