'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('./_assert.js');
const { makeDomainStore } = require('../sidecar/domain-store.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-domain-store-'));
try {
  const file = path.join(root, 'settings.json');
  const issues = [];
  const store = makeDomainStore({
    fs, path, file, version: 2,
    defaults: () => ({ enabled: true, count: 0 }),
    normalize: value => ({ enabled: value && value.enabled !== false, count: Math.max(0, Math.floor(Number(value && value.count) || 0)) }),
    encode: value => ({ settings: value }),
    decode: envelope => envelope.settings,
    migrate: (envelope, from) => from === 1 ? { version: 2, settings: envelope.config } : envelope,
    onIssue: (status, detail) => issues.push({ status, detail })
  });

  A.eq(store.load(), { value: { enabled: true, count: 0 }, status: 'absent', version: 2 }, 'absent state returns explicit defaults and provenance');
  const saved = store.save({ enabled: false, count: 3.9 });
  A.ok(saved.ok && saved.value.count === 3, 'save normalizes and read-back proves the committed value');
  A.eq(store.load().value, { enabled: false, count: 3 }, 'load decodes the versioned envelope');

  store.save({ enabled: true, count: 7 });
  fs.writeFileSync(file, '{torn');
  const recovered = store.load();
  A.eq(recovered.status, 'recovered', 'corrupt main recovers from the durable last-good backup');
  A.eq(recovered.value, { enabled: false, count: 3 }, 'recovery returns the previous committed value');
  A.ok(issues.some(issue => issue.status === 'recovered'), 'recovery is observable to the host');

  fs.writeFileSync(file, JSON.stringify({ version: 1, config: { enabled: false, count: 9 } }));
  A.eq(store.load().value, { enabled: false, count: 9 }, 'explicit migration upgrades an older envelope before decode');

  fs.writeFileSync(file, JSON.stringify({ version: 2, nope: true }));
  const invalid = store.load();
  A.eq(invalid.status, 'invalid', 'invalid current envelope fails to defaults with explicit status');
  A.eq(invalid.value, { enabled: true, count: 0 }, 'invalid state never leaks a partial value');

  // SPENDING LIMITS saved once and then damaged (12-24): there was no backup of a first save, so the limits fell back to the built-in ones
  // (no limit per run, none per agent) and nothing could tell that from a station where nobody ever set one.
  const caps = path.join(root, 'budget.json'), bak = caps + '.bak', said = [];
  const { host } = require('../sidecar/persist/index.js'), { writeFileDurable } = require('../sidecar/durable-write.js');
  const { quarantineCorrupt } = host({ fs, path, writeDurable: writeFileDurable });
  const make = () => makeDomainStore({ fs, path, file: caps, version: 1, twin: true, defaults: () => ({}), encode: value => ({ caps: value }), decode: e => (e && e.caps ? e.caps : undefined),
    onIssue: (status, d) => { said.push(status); if (status === 'corrupt') quarantineCorrupt(d.file, 'budget'); } });
  const read = () => { const r = make().load(); return [r.value, r.status, r.lost === true]; }, both = () => [caps, bak].map(f => JSON.parse(fs.readFileSync(f, 'utf8')).caps);
  A.eq(read(), [{}, 'absent', false], 'limits never set are not lost');
  make().save({ perRun: 2.5, perDay: 7.25 });
  A.eq(both(), [{ perRun: 2.5, perDay: 7.25 }, { perRun: 2.5, perDay: 7.25 }], 'the first save leaves two copies of the same limits');
  for (const damage of [Buffer.alloc(60), '{"version":1,"ca']) for (const target of [caps, bak]) {
    fs.writeFileSync(target, damage);
    A.eq([read()[0], both()], [{ perRun: 2.5, perDay: 7.25 }, [{ perRun: 2.5, perDay: 7.25 }, { perRun: 2.5, perDay: 7.25 }]], 'one damaged copy: exactly the saved limits, and two copies again');
  }
  make().save({ perRun: 1 }); fs.writeFileSync(caps, '{');
  A.eq(read(), [{ perRun: 1 }, 'recovered', false], 'the backup holds the limits in force, never the ones before them');
  fs.unlinkSync(bak); A.eq([read(), both()], [[{ perRun: 1 }, 'ok', false], [{ perRun: 1 }, { perRun: 1 }]], 'limits an older version saved once get their second copy at the next start');
  fs.writeFileSync(caps, '{'); fs.writeFileSync(bak, '');
  A.eq(read(), [{}, 'corrupt', true], 'no copy can be read: the defaults, and the store says that limits were lost');
  A.eq([read()[2], fs.existsSync(caps)], [true, false], 'the next start, with the damaged copy moved aside, still says it');
  fs.unlinkSync(bak); A.eq(read(), [{}, 'absent', true], 'and so it does with nothing left but that copy');
  make().save({}); A.eq(read(), [{}, 'ok', false], 'a new save, also of "the defaults", ends it');
  fs.writeFileSync(caps, '{"version":1}'); fs.writeFileSync(bak, '{"version":1}'); A.eq(read(), [{}, 'invalid', true], 'a file that holds no limits is a lost one too');
  A.ok(!said.includes('unbacked'), 'every second copy could be written');
  // locked for a moment at a start (12-24): waited for, not lost; no file is kept aside as "never read" at the next save
  make().save({ perRun: 3 });
  const lockedFor = times => { const waits = [], disk = Object.assign({}, fs, { readFileSync: (f, ...a) => { if (f === caps && times-- > 0) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); return fs.readFileSync(f, ...a); } });
    const r = makeDomainStore({ fs: disk, path, file: caps, version: 1, twin: true, pause: ms => waits.push(ms), defaults: () => ({}), encode: value => ({ caps: value }), decode: e => (e && e.caps ? e.caps : undefined) }).load(); return [r.value, r.lost === true, waits]; };
  A.eq([lockedFor(0), lockedFor(1), lockedFor(3)], [[{ perRun: 3 }, false, []], [{ perRun: 3 }, false, [20]], [{ perRun: 3 }, false, [20, 80, 200]]], 'limits that are locked for a moment are read, and a start without a lock waits for nothing');
  A.eq(require('../sidecar/persist/index.js').isUnread(caps), false, 'and they do not count as never read, so the next save keeps no stray copy');
  A.eq(lockedFor(9), [{}, true, [20, 80, 200]], 'limits that stay locked are said to be lost, as before');

  store.remove();
  A.ok(!fs.existsSync(file) && !fs.existsSync(file + '.bak'), 'remove clears main and recovery copy');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

A.report('domain-store.test');
