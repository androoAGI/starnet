'use strict';
/* PICTURES FROM AND TO THE PHONE (phone-images-1206). A paired phone sends a picture in parts (`attach`), the last part saves it
   with the desk's own attachment saver, and a send names it by path: the turn the model gets carries the same reference a desk
   turn carries. A phone may only name pictures the host saved for THAT phone and agent. A thread's user turns carry their
   attachment references (never bytes) so the phone can show them. */
const A = require('./_assert.js');
const { makeGateway, MAX_ATTACH_PART } = require('../sidecar/remote/gateway.js');
const { makeRemoteHost } = require('../sidecar/remote/host.js');

(async () => {
  const savedFiles = [];
  let ran = null;
  const history = [];
  const host = makeRemoteHost({
    now: () => 1000, newId: () => 'run_pic', broadcast: () => {}, roster: () => [{ agentId: 'forge' }, { agentId: 'scout' }], liveRuns: () => [],
    credentials: () => ({ ok: true }), classify: () => true,
    runOnce: async (o) => { ran = o; },
    transcript: { view: (_n, _s, o) => (o && o.op === 'streams') ? [] : history },
    deskSessions: () => [],
    saveAttachment: async (agentId, name, dataUrl) => {
      const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
      const buf = Buffer.from(m[2], 'base64');
      savedFiles.push({ agentId, name, mime: m[1], buf });
      return { ok: true, id: 'att' + savedFiles.length, name, path: '.attachments/att' + savedFiles.length + '.jpg', mediaType: m[1], kind: 'image', size: buf.length };
    }
  });
  const gw = makeGateway({ host, approvals: { size: () => 0 }, now: () => 1000 });
  const phone = { deviceId: 'dev_a' };

  // a picture in three parts, reassembled byte for byte
  const bytes = Buffer.alloc(70000); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7) & 255;
  const parts = [bytes.subarray(0, 30720), bytes.subarray(30720, 61440), bytes.subarray(61440)];
  let ref = null;
  for (let i = 0; i < parts.length; i++) {
    const r = await gw.call({ verb: 'attach', args: { agentId: 'forge', upload: 'up1', part: i, data: parts[i].toString('base64'), last: i === parts.length - 1, name: 'beach.jpg', mime: 'image/jpeg' } }, phone);
    A.eq(r.ok, true, 'part ' + i + ' accepted');
    if (i === parts.length - 1) ref = r.data;
  }
  A.eq(savedFiles.length, 1, 'the last part saves the picture once');
  A.ok(savedFiles[0].buf.equals(bytes), 'the saved bytes are the picture, reassembled in order');
  A.eq([savedFiles[0].agentId, savedFiles[0].mime], ['forge', 'image/jpeg'], 'saved into the chosen agent workspace with its type');
  A.eq(ref.path, '.attachments/att1.jpg', 'the phone gets the saved reference back');

  // limits and refusals
  A.ok(MAX_ATTACH_PART >= Math.ceil(30720 / 3) * 4, 'the phone part size (30 KB) fits under the gateway part ceiling');
  A.ok(MAX_ATTACH_PART * 4 / 3 + 1024 < 64 * 1024, 'a sealed part still fits the LAN door 64 KB request');
  A.eq((await gw.call({ verb: 'attach', args: { agentId: 'forge', upload: 'up2', part: 0, data: 'A'.repeat(MAX_ATTACH_PART + 4), last: true, mime: 'image/png' } }, phone)).ok, false, 'an oversized part is refused');
  A.eq((await gw.call({ verb: 'attach', args: { agentId: 'forge', upload: 'up3', part: 0, data: 'aGVsbG8=', last: true, mime: 'text/html' } }, phone)).ok, false, 'only picture types are taken');
  A.eq((await gw.call({ verb: 'attach', args: { agentId: 'forge', upload: 'up4', part: 0, data: 'not base64!', last: true, mime: 'image/png' } }, phone)).ok, false, 'a damaged part is refused');
  A.eq((await gw.call({ verb: 'attach', args: { agentId: 'nobody', upload: 'up5', part: 0, data: 'aGVsbG8=', last: true, mime: 'image/png' } }, phone)).ok, false, 'an unknown agent is refused');
  await gw.call({ verb: 'attach', args: { agentId: 'forge', upload: 'up6', part: 0, data: 'aGVsbG8=', last: false, mime: 'image/png' } }, phone);
  const skip = await gw.call({ verb: 'attach', args: { agentId: 'forge', upload: 'up6', part: 2, data: 'aGVsbG8=', last: true, mime: 'image/png' } }, phone);
  A.ok(!skip.ok && /missing/.test(skip.error), 'a skipped part is named, never saved as a broken picture');
  A.eq(savedFiles.length, 1, 'no refused upload saved anything');

  // a send names the picture: the model turn carries the reference, the text may be empty
  const bad = await gw.call({ verb: 'send', args: { agentId: 'forge', text: '', attachments: ['.attachments/someone-else.png'] } }, phone);
  A.ok(!bad.ok && /attach it again/.test(bad.error), 'a path the host did not save for this phone is refused');
  const other = await gw.call({ verb: 'send', args: { agentId: 'forge', text: 'look', attachments: [ref.path] } }, { deviceId: 'dev_b' });
  A.eq(other.ok, false, 'another phone cannot name this phone\'s picture');
  const wrongAgent = await gw.call({ verb: 'send', args: { agentId: 'scout', text: 'look', attachments: [ref.path] } }, phone);
  A.eq(wrongAgent.ok, false, 'a picture saved for one agent is not sent to another');
  const empty = await gw.call({ verb: 'send', args: { agentId: 'forge', text: '' } }, phone);
  A.eq(empty.ok, false, 'no text and no picture is still empty');
  const ok = await gw.call({ verb: 'send', args: { agentId: 'forge', text: '', attachments: [ref.path] } }, phone);
  A.eq(ok.ok, true, 'a picture alone is a message');
  for (let i = 0; i < 4 && !ran; i++) await new Promise(r => setImmediate(r));
  const last = ran && ran.messages[ran.messages.length - 1];
  A.eq(last && last.role, 'user', 'the run ends on the user turn');
  A.eq(last && last.attachments, [{ id: 'att1', name: 'beach.jpg', path: '.attachments/att1.jpg', mediaType: 'image/jpeg', kind: 'image' }], 'the turn carries the desk-shaped reference');
  A.eq(host.recentRuns()[0].title, 'a picture', 'a picture-only turn has a title on the desk');

  // Send is pressed before the first part leaves: an E-STOP while a picture is on its way holds the message (r5chat-5's phone half, 12-24)
  {
    const part = (upload, n, last) => gw.call({ verb: 'attach', args: { agentId: 'forge', upload, part: n, data: 'aGVsbG8=', last, name: 'late.jpg', mime: 'image/jpeg' } }, phone);
    const say = paths => gw.call({ verb: 'send', args: { agentId: 'forge', text: 'fix this', attachments: paths } }, phone);
    const first = (await part('held1', 0, true)).data.path;   // the first of two pictures has already arrived
    await part('held2', 0, false);
    ran = null; if (host.halted) host.halted();
    const second = (await part('held2', 1, true)).data.path, after = (await part('held3', 0, true)).data.path;
    for (const [paths, what] of [[[second], 'its picture was half way'], [[first, after], 'one of its two pictures came before the stop']]) {
      const r = await say(paths); for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r));
      A.ok(!r.ok && /E-STOP was pressed while your picture was on its way, so nothing was sent/.test(r.error) && !ran, 'no agent starts after the stop: ' + what + ' — ' + JSON.stringify(r) + (ran ? ', and it ran' : ''));
      ran = null;
    }
    const again = await say([after]); for (let i = 0; i < 4 && !ran; i++) await new Promise(r => setImmediate(r));
    A.ok(again.ok && !!ran, 'sent again after the stop (the phone uploads anew) it goes');
    A.ok(require('./helpers/source.js').sidecarFunctionSource('handleHalt').includes('remoteHost.halted();'), 'the E-STOP tells the phone host');
  }

  // a removed phone forgets its pictures
  host.stopDevice('dev_a');
  A.eq((await gw.call({ verb: 'send', args: { agentId: 'forge', text: 'again', attachments: [ref.path] } }, phone)).ok, false, 'a revoked phone can no longer name its pictures');

  // the thread carries a user turn's attachment references (never bytes), and only .attachments/ paths
  history.push({ role: 'user', content: '[image: beach.jpg]', streamId: 's1', agentId: 'forge', ts: 1, attachments: [{ id: 'att1', name: 'beach.jpg', path: '.attachments/att1.jpg', mediaType: 'image/jpeg', kind: 'image' }] });
  history.push({ role: 'user', content: 'and these', streamId: 's1', agentId: 'forge', ts: 1.5, attachments: [{ path: '../secret.txt', name: 'x' }, { path: 'C:/elsewhere.png' }, { path: '.attachments/../../x.png' }] });
  history.push({ role: 'assistant', content: 'Nice beach. ![the edit](out/beach-edit.png)', streamId: 's1', agentId: 'forge', ts: 2 });
  const rows = await host.thread({ streamId: 's1', limit: 60 });
  A.eq(rows[0].attachments, [{ path: '.attachments/att1.jpg', name: 'beach.jpg', kind: 'image', mediaType: 'image/jpeg' }], 'a user turn shows its pictures to the phone, and only saved attachments');
  A.eq([rows[0].labelOnly, rows[0].typed, rows[0].content], [true, undefined, '[image: beach.jpg]'], 'a picture-only turn is marked labelOnly (an added field): the content an older phone app shows is unchanged');
  A.eq(rows[1].labelOnly, undefined, 'a turn with words is never labelOnly');
  A.eq([rows[1].content, rows[1].attachments], ['and these', undefined], 'a reference outside the saved attachments folder never reaches the phone');
  A.eq(rows[2].attachments, undefined, 'an agent turn carries no attachment field');

  // a PROJECT run's picture (the review's finding 1): the run recorded it relative to its folder; the phone asks for folder + path
  {
    const path = require('path');
    const root = path.resolve('/proj-pics');
    const reads = [];
    const ph = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [{ agentId: 'forge' }], liveRuns: () => [],
      runHistory: () => [{ agentId: 'forge', projectRoot: root, artifacts: [{ kind: 'image', path: 'out/chart.png' }, { kind: 'image', path: path.join(root, 'out', 'abs.png') }] }],
      deliverables: async () => [], readFile: async (a, p) => { reads.push(p); return { ok: true, path: p }; } });
    const asked = root + (root.indexOf('\\') >= 0 ? '\\' : '/') + 'out/chart.png';   // exactly what the phone builds from the file row
    A.eq((await ph.fetchFile({ agentId: 'forge', path: asked })).ok, true, 'a project run picture opens on the phone (root + relative path, either slash)');
    A.eq((await ph.fetchFile({ agentId: 'forge', path: root + '/out/abs.png' })).ok, true, 'an absolute artifact opens whichever slash the phone joined with');
    A.eq((await ph.fetchFile({ agentId: 'forge', path: path.join(root, 'secrets.txt') })).ok, false, 'a file no run recorded in that folder is still refused');
    A.eq((await ph.fetchFile({ agentId: 'forge', path: path.join(root, 'out', '..', '..', 'etc', 'chart.png') })).ok, false, 'climbing out of the folder matches nothing');
    A.eq(reads.length, 2, 'only the recorded files were read');
  }

  // attachment names are redacted like the words around them
  {
    const rh = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [{ agentId: 'forge' }], liveRuns: () => [], deskSessions: () => [],
      redact: (t) => String(t).replace(/sk-[A-Za-z0-9]+/g, '[REDACTED]'),
      transcript: { view: (_n, _s, o) => (o && o.op === 'streams') ? [] : [{ role: 'user', content: 'see', streamId: 's2', ts: 1, attachments: [{ path: '.attachments/a.png', name: 'sk-abc123.png', kind: 'image' }] }] } });
    const rr = await rh.thread({ streamId: 's2', limit: 10 });
    A.eq(rr[0].attachments[0].name, '[REDACTED].png', 'a secret-shaped attachment name never reaches the phone raw');
  }

  // an old host (no saver) answers in words
  const oldHost = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [{ agentId: 'forge' }], liveRuns: () => [] });
  const oldR = await oldHost.attach({ deviceId: 'd', agentId: 'forge', upload: 'u', part: 0, data: 'aGk=', last: true, mime: 'image/png' });
  A.ok(oldR.ok === false && /cannot take pictures/.test(oldR.error), 'a station without the saver says so');

  A.report('remote pictures');
})().catch(e => { A.ok(false, e.stack); A.report('remote pictures'); });
