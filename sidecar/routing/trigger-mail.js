'use strict';
/* Read-only Gmail INBOX watcher for line triggers. One bounded IMAP session per mailbox per
   poll. The durable state is a UID high-water mark for each rule revision, never mail or
   credentials. A fresh/re-armed rule and a new UIDVALIDITY start at the NEXT delivery.
   admit() is synchronous and idempotent on (trigger id, Gmail message id). It returns ok for
   nonmatches as well as durable admissions. A refusal leaves the message for the next poll. */
const crypto = require('node:crypto');
const gmail = require('../mcp/transport.gmail-imap.js');
const imap = require('../mcp/imap-client.js');
const mail = require('../mcp/mail-parse.js');

const MAIL_POLL_MS = 60000;
const BATCH = 12, UID_WINDOW = 20000, RAW_CAP = 256 * 1024;
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
const revision = t => hash(JSON.stringify([t.updatedAt, t.lineId, t.config]));
const validUid = n => Number.isInteger(n) && n > 0 && n <= 0xffffffff;
const DISCONNECTED = 'Gmail: reconnect this mailbox or choose another Gmail (app password) account.';
const AUTH = 'Gmail: sign-in failed. Reconnect Gmail with a new app password to resume checking.';
const READ = 'Gmail: could not check the Inbox. StarNet will retry automatically.';
const STORE = 'Gmail: could not save the Inbox position. StarNet will retry automatically.';
const HELD = 'Gmail: delivery is waiting for this workflow to accept work.';

function normalizeMailState(raw) {
  const out = {};
  for (const [id, row] of Object.entries(raw || {})) {
    if (!/^trg_[a-z0-9]{8,24}$/.test(id) || !row || typeof row.rev !== 'string' ||
        !/^[a-f0-9]{32}$/.test(row.rev) || !validUid(row.validity) || !validUid(row.next)) continue;
    out[id] = { rev: row.rev, validity: row.validity, next: row.next };
  }
  return out;
}

// Use the mailbox part of From, not an arbitrary display name. Never treat a From
// header as authentication. Its entire message remains untrusted trigger data.
function message(attrs) {
  const key = Object.keys(attrs).find(k => /^BODY\[\](?:<0>)?$/.test(k));
  const raw = key && attrs[key], id = String(attrs['X-GM-MSGID'] || '');
  if (!Buffer.isBuffer(raw) || !/^[1-9]\d{0,19}$/.test(id)) throw new Error(READ);
  const parsed = mail.parseMessage(raw, { maxText: 32768 });
  const lines = mail.parseHeaders(raw.toString('utf8').split(/\r?\n\r?\n/, 1)[0]).filter(h => h.name === 'from');
  const source = lines.length === 1 ? lines[0].value.trim() : '';
  const pair = /^[^<>]*<([^<>]+)>$/.exec(source);
  const address = (pair ? pair[1] : source).trim();
  const from = /^[^\s@<>()",;:\\[\]\x00-\x1f\x7f]+@[a-z0-9.-]+$/i.test(address) ? address : null;
  return { id: BigInt(id).toString(16), from, subject: parsed.headers.subject || null, body: parsed.text,
    truncated: parsed.textTruncated || Number(attrs['RFC822.SIZE']) > raw.length };
}

function makeMailWatcher(d) {
  const pollMs = Math.max(1000, Number(d.pollMs) || MAIL_POLL_MS);
  const active = new Map(), timing = new Map(), checks = new Map();
  let cursors = null, closed = false;

  // Re-read the protected configuration at each boundary. IDs bind to the address,
  // so replacing the credential on the same connector cannot redirect an old rule.
  function mailboxes() {
    const rows = new Map();
    for (const c of d.configs() || []) {
      if (!c || c.enabled === false || c.transport !== 'http' || !gmail.productForUrl(c.url) || !c.token) continue;
      let cred;
      try { cred = gmail.parseCredential(c.token); } catch (e) { if (e.credentialInvalid) continue; throw e; }
      const id = 'gmail_' + hash(cred.address.toLowerCase());
      rows.set(id, { id, label: cred.address, key: hash(cred.password), cred });
    }
    return rows;
  }
  const accounts = () => Array.from(mailboxes().values(), ({ id, label }) => ({ id, label }));
  const enabled = t => t && t.kind === 'email' && t.enabled && t.config;
  const current = t => d.list().find(r => r.id === t.id && enabled(r) && revision(r) === revision(t));
  function status(id) {
    const t = d.list().find(r => r.id === id), c = checks.get(id);
    const account = enabled(t) && mailboxes().get(t.config.accountId);
    const live = c && account && c.key === account.key && c.rev === revision(t);
    const error = enabled(t) && !account ? DISCONNECTED : live ? c.error : null;
    return { ready: !!(live && !error && !closed && !d.halted()), lastCheckedAt: live ? c.lastCheckedAt : null, error };
  }
  function report(t, account, error) {
    const live = current(t);
    if (!live) return;
    const prev = checks.get(t.id), rev = revision(t);
    const lastCheckedAt = error ? (prev && prev.rev === rev ? prev.lastCheckedAt : null) : new Date(d.now()).toISOString();
    checks.set(t.id, { rev, key: account && account.key, lastCheckedAt, error });
    if (error || /^Gmail: /.test(live.lastError || '')) d.error(t.id, error);
  }
  function write(next) {
    try { d.save(next); } catch (e) { throw new Error(STORE); }
    cursors = next;
  }
  function advance(t, validity, next) {
    write({ ...cursors, [t.id]: { rev: revision(t), validity, next } });
  }

  async function scan(account, rules, control, time) {
    const signal = control.signal;
    const live = t => !closed && !signal.aborted && !d.halted() && current(t) &&
      mailboxes().get(account.id)?.key === account.key && d.canAccept(t.id).ok;
    const timer = setTimeout(() => control.abort(), 45000);
    let session;
    try {
      session = await imap.openSession({ host: gmail.IMAP_HOST, port: gmail.IMAP_PORT, connect: d.connect,
        signal, timeoutMs: 20000, maxBytes: 16 * 1024 * 1024 });
      if (!rules.some(live)) return;
      await session.login(account.cred.address, account.cred.password);
      if (!rules.some(live)) return;
      const { uidValidity, uidNext } = await session.examine('INBOX');
      if (!validUid(uidValidity) || !validUid(uidNext)) throw new Error(READ);
      const batches = new Map(), messages = new Map();
      for (const t of rules) {
        if (!live(t)) continue;
        const c = cursors[t.id];
        if (!c || c.rev !== revision(t) || c.validity !== uidValidity || c.next > uidNext) {
          advance(t, uidValidity, uidNext);
          report(t, account, null);
          continue;
        }
        if (c.next === uidNext) { report(t, account, null); continue; }
        // Search a bounded UID range, never '*': a reversed IMAP range includes the
        // last old message. Fetch only the oldest page; later UIDs remain pending.
        const end = Math.min(uidNext - 1, c.next + UID_WINDOW - 1);
        if (!batches.has(c.next)) {
          const uids = (await session.uidSearch(['UID', c.next + ':' + end]))
            .filter(uid => uid >= c.next && uid <= end).sort((a, b) => a - b).slice(0, BATCH);
          if (!live(t)) continue;
          const need = uids.filter(uid => !messages.has(uid));
          const rows = need.length ? await session.fetch(need.join(','),
            '(UID X-GM-MSGID RFC822.SIZE BODY.PEEK[]<0.' + RAW_CAP + '>)', true) : [];
          if (!live(t)) continue;
          for (const { attrs } of rows) {
            const uid = Number(attrs.UID);
            if (need.includes(uid) && Object.keys(attrs).some(k => k.startsWith('BODY[]'))) messages.set(uid, message(attrs));
          }
          batches.set(c.next, uids);
        }
        const uids = batches.get(c.next);
        let held = false, next = c.next;
        for (const uid of uids) {
          if (!live(t)) { held = true; break; }
          if (!messages.has(uid)) throw new Error(READ); // removed mid-fetch: repeat SEARCH next time
          const result = d.admit(current(t), messages.get(uid));
          if (!result || !result.ok) { held = true; break; }
          next = uid + 1;
          if (!result.ignored) advance(t, uidValidity, next);
        }
        // Batch skipped mail into a single cursor write. Never cross a refused UID.
        if (!held && uids.length < BATCH) next = end + 1;
        if (current(t) && cursors[t.id].next < next) advance(t, uidValidity, next);
        if (held) { if (live(t)) report(t, account, HELD); continue; }
        if (current(t) && !signal.aborted) report(t, account, null);
      }
      time.failures = 0;
    } catch (e) {
      if (closed || d.halted() || mailboxes().get(account.id)?.key !== account.key) return;
      if (e && (e.kind === 'auth' || e.authRejected)) time.rejected = true;
      const reason = time.rejected ? AUTH : e && e.message === STORE ? STORE : READ;
      time.failures = Math.min(4, time.failures + 1);
      for (const t of rules) report(t, account, reason);
    } finally {
      clearTimeout(timer);
      if (session) session.close();
      time.due = d.now() + Math.min(900000, pollMs * Math.pow(2, time.failures));
    }
  }

  async function poll() {
    if (closed) return;
    const rules = d.list().filter(enabled);
    if (!rules.length && !active.size && !cursors) return;
    const boxes = mailboxes();
    for (const [id, job] of active) {
      if (d.halted() || boxes.get(id)?.key !== job.key || !job.rules.some(current)) job.control.abort();
    }
    for (const id of timing.keys()) if (!boxes.has(id)) timing.delete(id);
    for (const id of checks.keys()) if (!rules.some(t => t.id === id)) checks.delete(id);
    if (!rules.length && !cursors) return;
    try {
      if (!cursors) cursors = normalizeMailState(d.load());
      const keep = Object.fromEntries(Object.entries(cursors).filter(([id]) =>
        rules.some(t => t.id === id && boxes.has(t.config.accountId)) && !d.halted()));
      if (Object.keys(keep).length !== Object.keys(cursors).length) write(keep);
    } catch (e) {
      for (const t of rules) report(t, boxes.get(t.config.accountId), STORE);
      return;
    }
    if (d.halted()) { checks.clear(); return; }
    const groups = new Map();
    for (const t of rules) {
      const id = t.config.accountId;
      if (!boxes.has(id)) { report(t, null, DISCONNECTED); continue; }
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(t);
    }
    const jobs = [];
    for (const [id, group] of groups) {
      if (active.has(id)) continue;
      const account = boxes.get(id);
      let time = timing.get(id);
      if (!time || time.key !== account.key) {
        time = { key: account.key, failures: 0, due: 0 };
        timing.set(id, time);
      }
      if (time.rejected) { for (const t of group) report(t, account, AUTH); continue; }
      const eligible = group.filter(t => d.canAccept(t.id).ok);
      if (!eligible.length) continue;
      if (time.due > d.now() && (time.failures || eligible.every(t => checks.get(t.id)?.rev === revision(t)))) continue;
      const control = new AbortController();
      active.set(id, { control, key: account.key, rules: eligible });
      jobs.push(scan(account, eligible, control, time).finally(() => active.delete(id)));
    }
    await Promise.all(jobs);
  }
  function close() {
    closed = true;
    for (const job of active.values()) job.control.abort();
  }
  return { accounts, status, poll, close };
}

module.exports = { makeMailWatcher, normalizeMailState, MAIL_POLL_MS };
