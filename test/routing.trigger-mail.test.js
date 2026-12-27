'use strict';
/* Lifetime, backpressure and restart tests over the real IMAP parser and a loopback mailbox.
   No Google account, public network, model or station data. */
const net = require('node:net');
const A = require('./_assert.js');
const { startFakeImap } = require('./helpers/fake-gmail.js');
const { ENDPOINT } = require('../sidecar/mcp/transport.gmail-imap.js');
const { makeMailWatcher, normalizeMailState, MAIL_POLL_MS } = require('../sidecar/routing/trigger-mail.js');

const address = 'me@example.com', password = 'abcdefghijklmnop';
const credential = address + ':' + password;
const config = { id: 'gmail-app-password', url: ENDPOINT, token: credential, transport: 'http', enabled: true };
const order = (uid, extra) => Object.assign({
  uid, msgid: String(1000 + uid), thrid: '123', flags: [], labels: [], inbox: true,
  raw: 'From: "Fiverr" <orders@example.com>\r\nSubject: =?UTF-8?Q?New_order_=23?=' + uid +
    '\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<p>Order <b>brief</b> &amp; terms.</p>'
}, extra || {});

function fixture(server) {
  const f = { now: 1751000000000, configs: [Object.assign({}, config)], rules: [], disk: {}, received: [], refused: false,
    paused: false, halted: false, failWrite: false, seen: new Set(), attempts: 0, sockets: [] };
  f.boot = () => {
    if (f.w) f.w.close();
    f.w = makeMailWatcher({
      now: () => f.now, configs: () => f.configs, list: () => f.rules, halted: () => f.halted,
      connect: () => {
        const socket = net.connect({ host: '127.0.0.1', port: server.port });
        f.sockets.push(socket);
        return socket;
      },
      canAccept: id => ({ ok: !f.paused && id !== f.unavailable }),
      admit: (t, m) => {
        f.attempts++;
        if (f.refused) return { ok: false };
        const key = t.id + ':' + m.id;
        if (!m.subject?.includes('New order')) return { ok: true, ignored: true };
        if (!f.seen.has(key)) f.received.push({ trigger: t.id, m });
        f.seen.add(key);
        return { ok: true };
      },
      load: () => f.disk,
      save: next => {
        if (f.failWrite) throw new Error('disk error ' + credential);
        f.disk = JSON.parse(JSON.stringify(next));
      },
      error: (id, error) => { const t = f.rules.find(r => r.id === id); if (t) t.lastError = error; }
    });
  };
  f.boot();
  f.add = () => {
    const t = { id: 'trg_abcdefgh' + f.rules.length, kind: 'email', updatedAt: f.now, lineId: 'line0',
      config: { accountId: f.w.accounts()[0].id, task: 'Read order', conditions: [] }, enabled: true };
    f.rules.push(t); return t;
  };
  f.tick = (count = 1) => { f.now += count * MAIL_POLL_MS; return f.w.poll(); };
  return f;
}

(async () => {
  const server = await startFakeImap({ messages: [order(1)], unsolicited: true });
  const f = fixture(server), m = server.state;
  try {
    f.configs.push({ ...config, url: 'https://example.com/' }, { ...config, enabled: false, token: 'off@x.org:' + password },
      { ...config, token: 'broken' }, { ...config, transport: 'stdio' });
    const accounts = f.w.accounts();
    A.ok(accounts.length === 1 && accounts[0].label === address && /^gmail_[0-9a-f]{32}$/.test(accounts[0].id),
      'only enabled, valid Gmail app-password credentials appear');
    A.ok(!JSON.stringify(accounts).includes(password), 'connector secret stays private');
    await f.tick();
    A.eq(m.connections, 0, 'a connected Gmail account alone never polls');
    const first = f.add(), second = f.add();
    A.ok(!f.w.status(first.id).ready, 'saved alone is not listening');
    await Promise.all([f.tick(), f.w.poll(), f.w.poll()]);
    A.eq(m.connections, 1, 'one login per mailbox for two rules and concurrent ticks');
    A.ok(f.w.status(first.id).ready && f.w.status(first.id).lastCheckedAt, 'ready only after the durable baseline');
    A.eq(f.disk[first.id].next, 2, 'arm at UIDNEXT');
    A.ok(!m.commands.some(c => /FETCH/.test(c)), 'old mail was not even fetched');
    m.messages.push(order(2), order(3, { inbox: false }), order(4, { raw: 'From: someone@example.com\r\nSubject: News\r\n\r\nNo order.' }));
    await f.w.poll();
    A.eq(m.connections, 1, 'ordinary ticks respect the poll interval');
    f.unavailable = f.add().id;
    await f.w.poll();
    A.eq(m.connections, 1, 'a blocked new rule does not bypass the poll interval for other rules');
    f.rules.pop();
    await f.tick();
    A.eq(f.received.map(r => r.trigger), [first.id, second.id], 'each active rule sees the same new order independently');
    A.eq(f.received[0].m, { id: '3ea', from: 'orders@example.com', subject: 'New order #2', body: 'Order brief & terms.', truncated: false },
      'decoded header, bare sender, readable body and stable Gmail id');
    A.eq(m.commands.filter(c => /UID FETCH/.test(c)).length, 1, 'same page fetched only once');
    A.ok(m.commands.some(c => /EXAMINE "INBOX"/.test(c)) && m.commands.some(c => /BODY\.PEEK\[\]/.test(c)) &&
      !m.commands.some(c => / SELECT | STORE | APPEND | EXPUNGE /.test(c)), 'read-only Inbox, never marks messages read');
    A.ok(!/order|brief|example|abcdefghijklmnop/i.test(JSON.stringify(f.disk)), 'cursor file holds no message, rule or account material');
    A.eq(f.disk[first.id].next, 5, 'an irrelevant email also advances the cursor');
    A.eq(normalizeMailState({ bad: {}, [first.id]: { ...f.disk[first.id], next: -1 } }), {}, 'corrupt cursors cannot generate UID ranges');

    f.boot();
    await f.tick();
    A.eq(f.attempts, 4, 'restart does not hand accepted messages back to the dispatcher');
    second.enabled = false; second.updatedAt++;
    f.refused = true; m.messages.push(order(5));
    await f.tick();
    A.eq(f.disk[first.id].next, 5, 'refused admission leaves the message pending');
    f.refused = false; f.paused = true;
    const count = m.connections;
    await f.tick();
    A.eq(m.connections, count, 'line preflight or rate limit prevents mailbox activity');
    f.paused = false;
    for (let i = 6; i < 22; i++) m.messages.push(order(i));
    await f.tick();
    A.ok(f.disk[first.id].next > 5 && f.disk[first.id].next < 22, 'backlog is batched');
    f.boot(); await f.tick();
    A.eq(f.disk[first.id].next, 22, 'the remainder survived restart');
    A.eq(f.received.slice(2).map(r => r.m.subject), Array.from({ length: 17 }, (_, i) => 'New order #' + (5 + i)),
      'ordered inbox delivery does not discard overflow');
    second.enabled = true; second.updatedAt++;
    first.updatedAt++; m.messages.push(order(22));
    await f.w.poll();
    A.eq([f.disk[first.id].next, f.disk[second.id].next], [23, 23], 'edit and re-enable rebaseline immediately');
    A.eq(f.received.length, 19, 'no backfill of mail received while paused or under an old rule');
    m.uidValidity++; m.messages.push(order(23));
    await f.tick();
    A.eq(f.received.length, 19, 'new UID namespace rebaselines, even if numbers overlap');
    A.eq(f.disk[first.id].validity, m.uidValidity, 'new namespace persisted');

    second.enabled = false;
    m.messages.push(order(24)); f.failWrite = true;
    await f.tick();
    A.ok(/save/.test(first.lastError) && !first.lastError.includes(password), 'cursor failure is visible without leaking disk errors');
    A.eq(f.disk[first.id].next, 24, 'failed write retains last durable cursor');
    f.failWrite = false; f.boot(); await f.tick();
    A.eq(f.received.length, 20, 'same idempotent job after a crash between admission and save');
    A.eq(f.disk[first.id].next, 25, 'recovery advances cursor');
    f.halted = true; m.messages.push(order(25));
    await f.tick();
    A.ok(!f.w.status(first.id).ready, 'E-STOP suspends the listener');
    f.halted = false; await f.tick();
    A.eq(f.received.length, 20, 'nothing accumulated during E-STOP fires on resume');
    const beforeSwap = m.connections;
    f.configs[0].token = 'someone@example.com:' + password;
    await f.tick();
    A.ok(f.w.accounts()[0].id !== accounts[0].id && !f.w.status(first.id).ready && /reconnect/.test(first.lastError),
      'changing the account on the connector never retargets an armed rule');
    A.eq(m.connections, beforeSwap, 'no login to the replacement mailbox');
    f.configs[0].token = address + ':pppppppppppppppp';
    await f.tick();
    A.ok(/sign-in/.test(first.lastError) && !/example|pppp/.test(first.lastError), 'hostile login errors are never surfaced');
    await f.tick(100); await f.tick(100);
    A.eq(m.connections, beforeSwap + 1, 'no retry hammer after Gmail rejects the app password');
    f.configs[0].token = credential;
    await f.w.poll();
    A.ok(f.w.status(first.id).ready && !first.lastError, 'repairing the credential resumes the same account');
    m.messages.push(order(26, { raw: 'From: "orders@example.com" <different@x.org>\r\nSubject: New order\r\n\r\n' + 'x'.repeat(300000) }));
    await f.tick();
    A.ok(f.received.at(-1).m.from === 'different@x.org' && f.received.at(-1).m.truncated && f.received.at(-1).m.body.length === 32768,
      'a spoofed display name is not a sender match, and large bodies are bounded');
    m.messages.push(order(21000));
    await f.tick();
    A.eq(f.disk[first.id].next, 20027, 'an empty UID range advances only as far as the bounded search');
    await f.tick();
    A.eq(f.received.at(-1).m.subject, 'New order #21000', 'sparse UID space never discards newer mail');
    f.rules = []; await f.tick();
    A.eq(f.disk, {}, 'removed rules have no cursor');
    A.ok(f.sockets.every(s => s.destroyed), 'sessions close on all paths');
  } finally { f.w.close(); await server.close(); }

  const noCodes = await startFakeImap({ noUidCodes: true });
  const broken = fixture(noCodes);
  try {
    const t = broken.add();
    await broken.tick();
    A.ok(!broken.w.status(t.id).ready && t.lastError && !broken.disk[t.id], 'missing UID metadata fails closed');
  } finally { broken.w.close(); await noCodes.close(); }
  const stalled = await startFakeImap({ stallAfterLogin: true });
  const slow = fixture(stalled);
  try {
    const t = slow.add(), reading = slow.tick();
    for (let i = 0; i < 100 && !stalled.state.logins.length; i++) await new Promise(r => setTimeout(r, 10));
    t.enabled = false; await slow.tick(); await reading;
    A.ok(stalled.state.logins.length === 1 && slow.sockets.every(s => s.destroyed) && !slow.disk[t.id],
      'disabling a rule aborts its active session, even when the server stalls');
  } finally { slow.w.close(); await stalled.close(); }
  A.report('routing.trigger-mail.test');
})().catch(e => { console.error(e); process.exit(1); });
