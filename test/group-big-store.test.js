/* node test/group-big-store.test.js — PHOTOS IN A GROUP CHAT DO NOT HOLD THE STATION UP (12-24). Every shared file rides as text in the one
   group store. Ten phone photos made it 53 MB, and each step of each reply, in any group, read, parsed and wrote all of it on the station's
   only thread. A large store is written beside the work now, as safely as before; a small one exactly as before. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { makeGroupSessions } = require('../sidecar/group-sessions.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'group-big-')), main = path.join(root, 'group-sessions.json');
const seen = { read: 0, sync: 0, async: 0 }, fault = { rename: false };
const isMain = f => path.resolve(String(f)) === main;
const spy = Object.assign({}, fs, {
  readFileSync: (f, ...a) => { if (isMain(f)) seen.read++; return fs.readFileSync(f, ...a); },
  renameSync: (a, b) => { if (isMain(b)) seen.sync++; return fs.renameSync(a, b); },
  promises: Object.assign({}, fs.promises, { rename: async (a, b) => { if (isMain(b)) { if (fault.rename) throw Object.assign(new Error('ENOSPC: no'), { code: 'ENOSPC' }); seen.async++; } return fs.promises.rename(a, b); } })
});
const uploadFile = (name, content) => { const b = Buffer.from(content, 'base64'); return { name, content, encoding: 'base64', bytes: b.length, hash: crypto.createHash('sha256').update(b).digest('hex') }; };
const open = () => makeGroupSessions({ fs: spy, path, root, now: () => Date.now(), id: () => crypto.randomUUID(), log() {}, isBusy: () => false, roster: () => [{ id: 'agent', name: 'NOVA' }, { id: 'pixel', name: 'PIXEL' }],
  uploadFile, decodeFile: f => ({ id: f.id, name: f.name }), validateProjectRoot: async r => r, projectGone: async () => '', freezeCommitted: true, execute: async () => ({}) });
const disk = () => JSON.parse(fs.readFileSync(main, 'utf8'));
const photo = () => crypto.randomBytes(1800000).toString('base64');
const reset = () => { seen.read = seen.sync = seen.async = 0; };

(async () => {
  let gs = open();
  const g = await gs.create({ members: ['agent', 'pixel'], leadId: 'agent', title: 'Photos' });
  reset();
  const first = photo(); await gs.attach(g.id, { name: 'p0.jpg', content: first, key: 'k0' });
  A.eq([seen.sync, seen.async], [1, 0], 'a small store is written as it always was');
  const second = photo(); await gs.attach(g.id, { name: 'p1.jpg', content: second, key: 'k1' });
  reset();
  await Promise.all([gs.attach(g.id, { name: 'p2.jpg', content: photo(), key: 'k2' }), gs.attach(g.id, { name: 'p3.jpg', content: photo(), key: 'k3' })]);
  const title = async t => gs.configure(g.id, { title: t, revision: (await gs.get(g.id)).revision });
  await title('Holiday');
  A.eq([seen.sync, seen.read], [0, 0], 'a large one never stops the thread for the disk and does not read its own last write back');
  A.eq(seen.async, 3, 'every change is still one whole write');
  const files = disk().groups[g.id].artifacts;
  A.eq([disk().groups[g.id].title, files.map(f => f.name), files[0].content === first && files[1].content === second], ['Holiday', ['p0.jpg', 'p1.jpg', 'p2.jpg', 'p3.jpg'], true], 'in order, with every byte, in the shape 0.16.0 reads');
  A.eq(JSON.parse(fs.readFileSync(main + '.bak', 'utf8')).groups[g.id].artifacts.length >= 3, true, 'and the write before it is the backup');
  A.eq((await gs.file(g.id, files[0].id)).content === first, true, 'a file opens from memory');

  fault.rename = true;
  let said = ''; try { await title('Lost'); } catch (e) { said = e.code; }
  fault.rename = false;
  A.eq([said, (await gs.get(g.id)).title, disk().groups[g.id].title], ['ENOSPC', 'Holiday', 'Holiday'], 'a write that failed is said, and neither memory nor disk took it');
  await title('Again');
  A.eq(disk().groups[g.id].title, 'Again', 'the next one lands');

  reset(); await gs.halt();
  A.eq([seen.sync, seen.async, disk().groups[g.id].paused], [1, 0, true], 'a stop is on the disk before anything else runs');
  gs.close(); gs = open(); await gs.ready;
  A.eq([(await gs.get(g.id)).title, (await gs.file(g.id, files[1].id)).content === second], ['Again', true], 'another start reads all of it');
  await gs.forget(() => true);
  A.eq([main, main + '.bak'].map(f => fs.readFileSync(f, 'utf8').includes(first.slice(0, 200))), [false, false], 'deleted photos leave the store and its backup');
  A.eq(fs.readdirSync(root).filter(n => !/^group-sessions\.json(\.bak)?$/.test(n)), [], 'and nothing else lies about');
  gs.close(); fs.rmSync(root, { recursive: true, force: true });
  A.report('group-big-store');
})().catch(e => { console.error(e); process.exit(1); });
