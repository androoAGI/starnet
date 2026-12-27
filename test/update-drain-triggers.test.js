/* node test/update-drain-triggers.test.js — WORK THAT ARRIVES WHILE AN UPDATE WAITS FOR LIVE AGENTS RUNS ONCE, AFTERWARDS (0.17 review A3).

   WAIT FOR AGENTS lasts as long as the longest run. A file, a Gmail message or a chat message that came in meanwhile was taken as usual,
   its run was refused by the update, and it was already marked as handled: it never ran, not even after the restart. Now nothing is
   claimed while the update waits: a file stays in its folder unmarked, the mail position stays where it was, a webhook is told to come
   back, a chat message is kept in the chat's own order and the chat is told, and RUN NOW says why it cannot start.

   REAL: the station of test/helpers/update-rig.js (floor, run table, update barrier, job records, trigger runner, channel store and hub), the
   folder watcher on real files, the Gmail poll over an in-process mailbox, and the webhook door and RUN NOW lifted from sidecar/index.js,
   the door with the real Idempotency-Key store. STAND-IN: the model call and the clock. */
'use strict';
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const A = require('./_assert.js');
const Rig = require('./helpers/update-rig.js');
const { startFakeImap } = require('./helpers/fake-gmail.js');
const { readSidecarSource } = require('./helpers/source.js');
const { note: failNote } = require('../sidecar/failopen.js');
const { writeFileDurable } = require('../sidecar/durable-write.js');
const { makeFolderWatcher } = require('../sidecar/routing/trigger-folder.js');
const { makeMailWatcher, MAIL_POLL_MS } = require('../sidecar/routing/trigger-mail.js');
const { makeRequestReservations } = require('../sidecar/request-reservations.js');
const { ENDPOINT } = require('../sidecar/mcp/transport.gmail-imap.js');
const LineTriggers = require('../sidecar/routing/triggers.js');
const TriggerEvents = require('../sidecar/routing/trigger-events.js');
const LineJobs = require('../sidecar/routing/linejobs.js');
const cron = require('../sidecar/cron.js');
const cronStore = require('../sidecar/cron-store.js');

const src = readSidecarSource();
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-drain-triggers-'));
let folders = 0;
const newFolder = name => { const d = path.join(sandbox, name + '-' + (++folders)); fs.mkdirSync(d, { recursive: true }); return d; };
const EVERY = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2'];   // every step of line A and of the line its OUTBOX sends on to
const TWICE = EVERY.map(a => [a, 2]), times = s => EVERY.map(a => [a, s.worked().filter(x => x === a).length]);   // two jobs: line B may still work on the first while line A does the second
const wait = async s => { const r = await s.wait(); s.clock += 1000; return r; };   // what comes next comes later
const copy = x => JSON.parse(JSON.stringify(x));

(async () => {
  let imap = null;
  try {
    /* ---- 1. FOLDER. A file waits in its folder, unmarked ---- */
    const watcher = makeFolderWatcher({ fsp: fs.promises, pathMod: path, settleMs: 0 });
    const drop = (dir, name) => { const f = path.join(dir, name); fs.writeFileSync(f, 'the words of ' + name); fs.utimesSync(f, 0.5, 0.5); };
    const look = async s => { for (let i = 0; i < 2; i++) { s.clock += 5; await s.triggerRunner.tickFolders(); } };   // a file counts once two looks saw it unchanged
    const folderRule = (s, dir) => s.triggerRunner.create({ kind: 'folder', lineId: s.lines.A, name: 'Orders', config: { path: dir, task: 'Sort it' } }, { baselineKeys: [] }).trigger.id;
    for (const how of ['restart', 'cancel']) {
      const at = '(1, ' + how + ') ', dir = newFolder('in'), s = Rig.make({ workspace: newFolder('ws'), triggers: { watcher } }), id = folderRule(s, dir), end = s.busy();
      await wait(s);
      drop(dir, 'order.txt');
      await look(s); await look(s);
      const v = s.triggerRunner.view(id);
      A.eq([s.worked(), s.refused, s.triggerRunner.seenFor(id)], [[], [], {}], at + 'a file dropped during the wait starts nothing and is not marked as fired');
      A.eq([v.fires, v.lastError], [0, null], at + 'and no error is left on the rule');
      A.ok(/update/i.test(String(v.blockedBy)), at + 'while it waits the rule says why: ' + v.blockedBy);
      let next = s;
      if (how === 'restart') {
        await end();
        A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
        await look(s);
        A.eq([s.worked(), s.triggerRunner.seenFor(id)], [[], {}], at + 'nor is it claimed between the recovery point and the restart');
        next = s.restart();
      } else { s.prep.cancel(); await end(); }
      await look(next);
      A.ok(await next.until(() => next.worked().length >= 6), at + 'afterwards the file is found');
      await next.quiet(); await look(next); await next.quiet();
      A.eq([next.worked(), next.refused], [EVERY, []], at + 'and runs exactly once, through every step');
      A.eq(next.triggerRunner.view(id).blockedBy, null, at + 'and the rule no longer says it waits');
    }
    {
      // two files at once: the second is waiting behind the first one's workflow when WAIT is pressed
      const at = '(1, behind a fire) ', dir = newFolder('in'), s = Rig.make({ workspace: newFolder('ws'), triggers: { watcher } }), id = folderRule(s, dir);
      s.during.A1 = async () => { A.ok(await s.until(() => s.triggerRunner.view(id).queued === 1), at + 'the second file is queued'); await wait(s); };
      drop(dir, '1.txt'); drop(dir, '2.txt');
      await look(s);
      A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
      A.eq([s.worked(), s.refused], [EVERY, []], at + 'the first file\'s workflow finishes and the second does not start');
      A.eq([Object.keys(s.triggerRunner.seenFor(id)).map(k => k.slice(0, 5)), s.triggerRunner.view(id).lastError, s.jobsOn(s.lines.A).length], [['1.txt'], null, 1], at + 'the second is back in its folder: not marked, no error, no job');
      const next = s.restart();
      await look(next);
      A.ok(await next.until(() => next.worked().length >= 6), at + 'after the restart the second file is found');
      await next.quiet(); await look(next); await next.quiet();
      A.eq([next.worked(), /2\.txt/.test(next.texts.A1)], [EVERY, true], at + 'and runs exactly once');
    }

    /* ---- 2. GMAIL. The position in the mailbox stays where it was ---- */
    {
      const at = '(2) ', mail = (uid, subject) => ({ uid, msgid: String(1000 + uid), thrid: '1', flags: [], labels: [], inbox: true, raw: 'From: a@example.com\r\nSubject: ' + subject + '\r\n\r\nPlease ship it.' });
      imap = await startFakeImap({ messages: [mail(1, 'old')] });
      const poller = s => makeMailWatcher({
        now: () => s.clock, configs: () => [{ id: 'gmail-app-password', url: ENDPOINT, token: 'me@example.com:abcdefghijklmnop', transport: 'http', enabled: true }], halted: () => false,
        connect: () => net.connect({ host: '127.0.0.1', port: imap.port }), list: s.triggerRunner.records, canAccept: s.triggerRunner.canAccept, admit: s.triggerRunner.admitEvent,
        load: () => copy(s.disk.mail || {}), save: v => { s.disk.mail = copy(v); }, error: (id, m) => (m ? s.triggerRunner.recordError(id, m) : s.triggerRunner.clearError(id))
      });
      const check = (s, w) => { s.clock += MAIL_POLL_MS; return w.poll(); };
      const s = Rig.make({ workspace: newFolder('ws') }), w = poller(s);
      const id = s.triggerRunner.create({ kind: 'email', lineId: s.lines.A, name: 'Mail', config: { accountId: w.accounts()[0].id, task: 'Read it', conditions: [] } }).trigger.id;
      await check(s, w);
      const cursor = copy(s.disk.mail);
      A.eq(cursor[id].next, 2, at + 'control: the rule listens from the newest message on');
      const end = s.busy();
      await wait(s);
      imap.state.messages.push(mail(2, 'order'));
      await check(s, w); await check(s, w);
      A.eq([s.worked(), s.refused, s.disk.mail, s.disk.jobs.jobs.length], [[], [], cursor, 0], at + 'a message that arrives during the wait is not claimed: no run, no job, the mail position unmoved');
      A.eq([s.triggerRunner.view(id).lastError, w.status(id).error], [null, null], at + 'and no error is left on the rule');
      await end();
      A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
      w.close();
      const next = s.restart(), w2 = poller(next);
      await check(next, w2);
      A.ok(await next.until(() => next.worked().length >= 6), at + 'after the restart the message is found');
      await next.quiet(); await check(next, w2); await next.quiet();
      A.eq([next.worked(), /order/.test(next.texts.A1), (next.disk.mail[id] || {}).next], [EVERY, true, 3], at + 'and runs exactly once');
      w2.close();
    }

    /* ---- 3. WEBHOOK. The sender is told to come back, in the way senders' own retries understand ---- */
    const names = ['updatePreparation', 'triggerJson', 'triggerRunner', 'LineTriggers', 'triggerHookKey', 'readBody', 'cancelTriggerJob', 'LineJobs', 'lineJobs', 'lineJobsStorageIssue', 'lineRunner', 'lineResume', 'LineResume',
      'failNote', 'requestReservations', 'crypto', 'TriggerEvents'];
    const doorSrc = new Function(...names, A.fnBody(src, 'async function serveTriggerHook(') + '\nreturn serveTriggerHook;');
    const door = (s, workspace) => {
      const serve = doorSrc(s.prep, (res, status, body, headers) => { res.status = status; res.body = body; res.headers = headers || {}; res.headersSent = true; }, s.triggerRunner, LineTriggers, () => 'hook-key',
        async req => { if (req.meanwhile) await req.meanwhile(); return req.body; }, null, LineJobs, s.disk.jobs, null, s.lineRunner, null, null, failNote,
        makeRequestReservations({ fs, path, workspaces: workspace, now: () => s.clock, writeDurable: writeFileDurable }), crypto, TriggerEvents);
      return async (id, more) => { const res = {}; await serve(Object.assign({ method: 'POST', url: '/api/hooks/' + id, headers: { 'content-type': 'text/plain', 'idempotency-key': 'delivery-1' }, body: 'ship 3 boxes' }, more), res, id); return res; };
    };
    const hookRule = s => s.triggerRunner.create({ kind: 'webhook', lineId: s.lines.A, name: 'Shop', config: { task: 'Ship it' } }, { secretHash: LineTriggers.hashSecret('hook-key') }).trigger.id;
    {
      const at = '(3) ', workspace = newFolder('ws'), s = Rig.make({ workspace }), id = hookRule(s), end = s.busy(), post = door(s, workspace);
      await wait(s);
      const told = await post(id);
      A.eq([told.status, told.headers['Retry-After'], told.body.ok, told.body.code], [503, '60', false, 'UPDATE_DRAINING'], at + 'a sender is told the station is unavailable and when to try again');
      A.ok(/update/i.test(told.body.error), at + 'and why: ' + told.body.error);
      A.eq([s.worked(), s.disk.jobs.jobs.length], [[], 0], at + 'and nothing was accepted');
      await end();
      A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
      const frozen = await post(id);
      A.eq([frozen.status, frozen.headers['Retry-After'], frozen.body.code], [503, '60', 'UPDATE_MUTATIONS_FROZEN'], at + 'the same answer up to the restart');
      const next = s.restart(), again = door(next, workspace);
      A.eq((await again(id)).status, 202, at + 'the same delivery, tried again after the restart, is accepted');
      A.ok(await next.until(() => next.worked().length >= 6), at + 'and runs');
      await next.quiet();
      A.eq((await again(id)).status, 202, at + 'a further retry gets the same receipt');
      await next.quiet();
      A.eq(next.worked(), EVERY, at + 'and starts no second run');
    }
    {
      // the wait begins while a delivery's body is still coming in
      const at = '(3, mid-delivery) ', workspace = newFolder('ws'), s = Rig.make({ workspace }), id = hookRule(s), end = s.busy();
      const late = await door(s, workspace)(id, { meanwhile: () => wait(s) });
      A.eq([late.status, late.headers['Retry-After']], [429, '60'], at + 'it is not accepted either: ' + JSON.stringify(late.body));
      A.eq([s.worked(), s.refused, s.disk.jobs.jobs.length, s.triggerRunner.view(id).lastError], [[], [], 0, null], at + 'no job, no run, no error on the rule');
      await end();
      A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
      const next = s.restart();
      A.eq((await door(next, workspace)(id)).status, 202, at + 'the refusal is not remembered: the same delivery is accepted after the restart');
      A.ok(await next.until(() => next.worked().length >= 6), at + 'and runs');
      await next.quiet();
      A.eq(next.worked(), EVERY, at + 'exactly once');
    }
    {
      // two deliveries accepted BEFORE the wait, the second still behind the first: their senders were told 202
      const at = '(3, accepted before) ', workspace = newFolder('ws'), s = Rig.make({ workspace }), id = hookRule(s), post = door(s, workspace);
      s.during.A1 = async () => { await s.until(() => s.triggerRunner.view(id).queued === 1); await wait(s); };
      const both = await Promise.all([post(id), post(id, { headers: { 'idempotency-key': 'delivery-2' }, body: 'ship 4 boxes' })]);
      A.eq(both.map(r => r.status), [202, 202], at + 'both are accepted');
      A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
      A.eq([times(s), s.refused, s.jobsOn(s.lines.A).map(j => j.status)], [TWICE, [], ['delivered', 'delivered']], at + 'the update waits for both, and both finish');
    }

    /* ---- 4. CHAT. A message is kept in the chat's own order, the chat is told once, and it runs when the wait is over ---- */
    const kept = s => s.said.filter(x => /kept/i.test(x[1]));
    for (const how of ['restart', 'cancel']) {
      const at = '(4, rule, ' + how + ') ', s = Rig.make({ workspace: newFolder('ws') }), end = s.busy();
      s.triggerRunner.create({ kind: 'channel', lineId: s.lines.A, name: 'Orders', config: { channel: 'telegram', task: 'Ship it', conditions: [{ field: 'text', op: 'contains', value: 'order' }] } });
      await wait(s);
      await s.say(7, 'order: 3 boxes'); s.up(); await s.quiet(); await s.say(7, 'order: 4 boxes');   // the channel reconnects in between
      A.eq([s.worked(), s.refused, s.disk.jobs.jobs.length], [[], [], 0], at + 'messages a chat rule would take start nothing and are not taken');
      A.eq([s.said.length, kept(s).length], [1, 1], at + 'the chat is told once that its messages are kept: ' + JSON.stringify(s.said));
      A.eq(/run failed|could not start/i.test(JSON.stringify(s.said)), false, at + 'and is not told that anything failed');
      let next = s;
      if (how === 'restart') { await end(); A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point'); next = s.restart(); next.up(); }
      else { s.prep.cancel(); await end(); s.later(); }
      A.ok(await next.until(() => next.worked().length >= 12), at + 'afterwards both are taken');
      await next.quiet(); next.up(); next.later(); await next.quiet();
      A.eq([times(next), next.refused], [TWICE, []], at + 'and each runs exactly once');
      A.eq(next.jobsOn(next.lines.A).map(j => /(\d) boxes/.exec(j.text)[1]).sort(), ['3', '4'], at + 'as one job each');
    }
    {
      // a plain message, and a second one typed after the update was cancelled but before the first has started: still in order
      const at = '(4, plain) ', s = Rig.make({ workspace: newFolder('ws') }), end = s.busy(), asked = [];
      const heard = async () => { s.during.helper = async ro => { asked.push(ro.messages[ro.messages.length - 1].content); await heard(); }; };
      await heard(); await wait(s);
      await s.say(9, 'first question');
      A.eq([s.worked(), s.refused, s.said.map(x => x[0])], [[], [], ['9']], at + 'it does not start, and its chat is told');
      s.prep.cancel(); await end();
      await s.say(9, 'second question');
      A.eq(asked, [], at + 'a later message does not overtake it');
      s.later();
      A.ok(await s.until(() => asked.length >= 2), at + 'then both run');
      await s.quiet(); s.later(); await s.quiet();
      A.eq([asked, s.said.slice(1)], [['first question', 'second question'], [['9', 'work of helper'], ['9', 'work of helper']]], at + 'once each, in the order they were sent, and both are answered');
    }
    {
      // the chat's own agent is the one the update waits for
      const at = '(4, its agent at work) ', steered = [], s = Rig.make({ workspace: newFolder('ws'), chat: { steerRun: async (runId, words) => { steered.push(words); return { ok: true }; } } });
      s.during.helper = async () => { await wait(s); await s.say(9, 'and keep it short'); await s.say(9, 'this photo too', { media: [{ kind: 'photo', name: 'p.jpg' }] }); };
      await s.say(9, 'write the summary');
      A.eq(steered, ['and keep it short'], at + 'a follow-up still joins the work it is about');
      A.ok(s.said.some(x => x[1] === 'work of helper') && !s.said.some(x => /Stopped the earlier task/.test(x[1])), at + 'one that cannot join does not stop that work: ' + JSON.stringify(s.said));
      A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
      const next = s.restart(); next.up();
      A.ok(await next.until(() => next.worked().length >= 1), at + 'it runs after the restart');
      await next.quiet(); next.up(); await next.quiet();
      A.eq([next.worked(), /this photo too/.test(next.texts.helper)], [['helper'], true], at + 'once');
    }
    {
      // a group with topics: the agent works in topic 1, the next message comes from topic 2 and is corrected there
      const at = '(4, topics) ', sent = [], asked = [], s = Rig.make({ workspace: newFolder('ws'), chat: { send: async (chatId, text, opts) => { sent.push([text, opts || {}]); return { ok: true, messageId: 'r' + sent.length }; } } });
      const group = (threadId, messageId, more) => Object.assign({ chatType: 'group', threadId, messageId }, more);
      s.during.helper = async () => { await wait(s); await s.say(9, 'count the boxs', group('2', 'm2')); await s.say(9, 'count the boxes', group('2', 'm2', { edited: true, editDate: 5 })); await s.say(9, 'and the bags', group('2', 'm3')); };
      await s.say(9, 'write the summary', group('1', 'm1'));
      A.eq(sent.map(x => [x[1].threadId, x[1].replyTo]), [['2', 'm2'], ['1', 'm1']], at + 'the notice answers the message it is about, once, and the work under way still answers in its own topic');
      A.eq(sent[1][0], 'work of helper', at + 'which finished: nothing stopped it');
      s.prep.cancel();
      const heard = () => { s.during.helper = async ro => { asked.push(ro.messages[ro.messages.length - 1].content); heard(); }; };
      heard(); s.later();
      A.ok(await s.until(() => asked.length >= 2), at + 'afterwards all of it runs');
      await s.quiet(); s.later(); await s.quiet();
      A.eq([asked.length, /edited/.test(asked[0]), /count the boxes$/.test(asked[0]), /and the bags$/.test(asked[1])], [2, false, true, true], at + 'in order, the corrected words in place of the first ones, which never run: ' + JSON.stringify(asked));
    }
    for (const when of ['in the moment two quick messages are joined', 'in that moment, for a chat rule', 'while its run is being prepared']) {
      // the message came in before the wait, and the wait begins before its run does
      const at = '(4, WAIT pressed ' + when + ') ', rule = /rule/.test(when), chat = rule ? 7 : 9, work = rule ? EVERY : ['helper'];
      let s = null, pressed = false; const press = async () => { if (!pressed) { pressed = true; await wait(s); } };
      s = Rig.make({ workspace: newFolder('ws'), chat: when[0] === 'i' ? { textBatchWaitMs: 350, sleep: () => press() } : { fetchMedia: async () => { await press(); return { ok: false, error: 'gone' }; }, saveAttachment: () => ({}) } });
      if (rule) s.triggerRunner.create({ kind: 'channel', lineId: s.lines.A, name: 'Days', config: { channel: 'telegram', task: 'Sort it', conditions: [{ field: 'text', op: 'contains', value: 'day' }] } });
      const end = s.busy();
      await s.say(chat, 'summarise my day', when[0] === 'i' ? null : { media: [{ kind: 'photo', name: 'p.jpg' }] });
      A.ok(pressed, at + 'fixture: the wait began on the way');
      A.eq([s.worked(), kept(s).length, s.said.length], [[], 1, 1], at + 'it is kept too: ' + JSON.stringify(s.said));
      await end();
      A.ok(await s.until(() => s.prep.status().ready), at + 'the update gets its recovery point');
      const next = s.restart({ chat: null }); next.up();
      A.ok(await next.until(() => next.worked().length >= work.length), at + 'it runs after the restart');
      await next.quiet(); next.up(); next.later(); await next.quiet();
      A.eq([next.worked(), next.refused], [work, []], at + 'once');
      A.eq(next.said.map(x => x[1]), [rule ? 'Job received. Follow its progress in Workflows.' : 'work of helper'], at + 'and is answered, with no word of a second go');
    }

    /* ---- 5. RUN NOW. Pressed during the wait it says so, and leaves the schedule as it was ---- */
    {
      const now = Date.parse('2026-12-21T09:00:00Z'), job = cronStore.makeJob({ id: 'r1', prompt: 'p', schedule: cron.parseSchedule('in 1h', now) }, { id: 'r1', now }), before = copy(job);
      const run = new Function('readBody', 'cronStore', 'cronJobs', 'updateHolding', 'cronDriver', 'SchedulerState', 'spendWait', A.fnBody(src, 'async function handleCronRun(') + '\nreturn handleCronRun;')(async () => '{"id":"r1"}', cronStore, [job], () => true,
        { leases: new Map(), settleRun: () => { throw new Error('settled'); } }, require('../sidecar/scheduler-state.js'), { press: async () => null });
      const res = { writeHead(status) { res.status = status; }, end(text) { res.body = JSON.parse(text); } };
      let threw = null;
      try { await run({}, res); } catch (e) { threw = e.message; }
      A.eq([threw, res.status], [null, 409], '(5) RUN NOW is refused before anything starts');
      A.ok(res.body && /update/i.test(res.body.error) && !/routine/i.test(res.body.error), '(5) in words: ' + JSON.stringify(res.body));
      A.eq(job, before, '(5) and the schedule is untouched');
    }
  } finally {
    if (imap) await imap.close();
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
  A.report('update-drain-triggers.test');
})().catch(e => { console.error(e); process.exit(1); });
