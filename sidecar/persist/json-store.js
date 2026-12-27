/* sidecar/persist/json-store.js — Reusable JsonStore and JsonlLedger bases over sidecar/persist.

   Wave 2H architectural foundation: provides ONE canonical implementation for StarNet's single-file
   JSON state stores and append-only JSONL ledgers, unifying crash recovery (.bak), corrupt quarantine,
   keyed async serialization, optional stat-signature read caching, and non-blocking async durability.

   Exports:
     createJsonStore(opts)    -> { file, load, readTagged, save, saveAsync, update, exists, signature, mutex }
     createJsonlLedger(opts)  -> { file, append, appendAsync, readAll, compact, compactAsync, mutex } */
'use strict';

const read = require('./read.js');
const { replaceJson, replaceJsonAsync } = require('./replace.js');
const { writeAtomic } = require('./write.js');
const { writeAtomicAsync } = require('./write-async.js');
const { moveAside } = require('./quarantine.js');
const { note: failNote } = require('../failopen.js');

function makeLocalMutex() {
  const tails = new Map();
  function run(key, fn) {
    const k = String(key);
    const prev = tails.get(k) || Promise.resolve();
    const result = prev.then(fn, fn);
    const tail = result.then(function () {}, function () {});
    tails.set(k, tail);
    tail.then(function () { if (tails.get(k) === tail) tails.delete(k); });
    return result;
  }
  return { run, size: () => tails.size };
}

function ensureParentDirSync(fs, pathMod, file, tag) {
  if (!pathMod || typeof pathMod.dirname !== 'function' || typeof fs.mkdirSync !== 'function') return;
  try { fs.mkdirSync(pathMod.dirname(file), { recursive: true }); }
  catch (e) { failNote(tag + '.mkdir', e); }
}

async function ensureParentDirAsync(fsp, fs, pathMod, file, tag) {
  if (!pathMod || typeof pathMod.dirname !== 'function') return;
  const dir = pathMod.dirname(file);
  if (fsp && typeof fsp.mkdir === 'function') {
    try { await fsp.mkdir(dir, { recursive: true }); return; }
    catch (e) { failNote(tag + '.mkdirAsync', e); }
  }
  ensureParentDirSync(fs, pathMod, file, tag);
}

function createJsonStore(opts) {
  const o = opts || {};
  const fs = o.fs;
  const hasCustomSyncWriter = typeof o.writeDurable === 'function' && typeof o.writeDurableAsync !== 'function';
  const fsp = hasCustomSyncWriter ? null : (o.fsp || (fs && fs.promises) || null);
  const pathMod = o.path;
  const file = String(o.file || '');
  if (!fs || typeof fs.readFileSync !== 'function') throw new Error('createJsonStore: injected fs is required');
  if (!file) throw new Error('createJsonStore: file path is required');

  const tag = String(o.tag || 'json-store');
  const defaults = typeof o.defaults === 'function' ? o.defaults : () => (o.defaults !== undefined ? o.defaults : {});
  const normalize = typeof o.normalize === 'function' ? o.normalize : (v => v);
  const validate = typeof o.validate === 'function' ? o.validate : null;
  const writeDurable = typeof o.writeDurable === 'function' ? o.writeDurable : writeAtomic;
  const writeDurableAsync = typeof o.writeDurableAsync === 'function' ? o.writeDurableAsync : writeAtomicAsync;
  const mutex = o.mutex || makeLocalMutex();
  const onRecover = typeof o.onRecover === 'function' ? o.onRecover : null;
  const onCorrupt = typeof o.onCorrupt === 'function' ? o.onCorrupt : null;
  const quarantineOnRead = o.quarantineOnRead !== false;
  let writeGen = 0;

  function readTagged(readOpts) {
    const r = read.readTagged({ fs }, file, readOpts);
    if (r.status === 'recovered') {
      if (read.isBad(r.main)) {
        if (onCorrupt) {
          try { onCorrupt(file, r); } catch (e) { failNote(tag + '.onCorrupt', e); }
        } else if (quarantineOnRead) {
          const moved = moveAside({ fs }, file, 'corrupt');
          if (!moved.ok && !moved.absent) failNote(tag + '.quarantine', moved.error);
        }
      }
      if (onRecover) {
        try { onRecover(file, r); } catch (e) { failNote(tag + '.onRecover', e); }
      }
    } else if (r.status === 'unreadable') {
      failNote(tag + '.unreadable', r.err || new Error('store unreadable: ' + file));
    } else if (r.status === 'corrupt' && onCorrupt) {
      let okAll = true;
      for (const bad of read.badCopies(file, r)) {
        try { okAll = !!onCorrupt(bad, r) && okAll; }
        catch (e) { failNote(tag + '.onCorrupt', e); okAll = false; }
      }
      if (okAll) {
        const after = read.readTagged({ fs }, file, readOpts);
        if (after.status === 'absent') return Object.assign(after, { quarantined: r.problemFile || file });
      }
    }
    return r;
  }

  function load() {
    const r = readTagged();
    if (r.status === 'ok' || r.status === 'recovered') return normalize(r.value);
    return normalize(defaults());
  }

  function save(value, saveOpts) {
    const normalized = normalize(value);
    if (validate) validate(normalized);
    ensureParentDirSync(fs, pathMod, file, tag);
    try {
      return replaceJson({ fs, path: pathMod, writeDurable }, file, normalized, saveOpts);
    } finally {
      writeGen++;
    }
  }

  async function saveAsync(value, saveOpts) {
    const normalized = normalize(value);
    if (validate) validate(normalized);
    if (!fsp || typeof fsp.rename !== 'function') return save(normalized, saveOpts);
    await ensureParentDirAsync(fsp, fs, pathMod, file, tag);
    try {
      return await replaceJsonAsync({ fs, fsp, path: pathMod, writeDurableAsync }, file, normalized, saveOpts);
    } finally {
      writeGen++;
    }
  }

  function update(mutator) {
    return mutex.run(file, async () => {
      const r = readTagged({ keepRaw: true });
      if (r.status === 'unreadable' || r.status === 'corrupt') {
        const err = new Error(tag + ': refusing to update ' + file + ' (' + r.status + ')');
        err.code = r.status === 'unreadable' ? 'ESTORE_UNREADABLE' : 'ESTORE_CORRUPT';
        err.cause = r.err;
        throw err;
      }
      const cur = (r.status === 'ok' || r.status === 'recovered') ? normalize(r.value) : normalize(defaults());
      const next = await mutator(cur);
      if (next === undefined) return cur;
      const prior = r.status === 'ok' ? { status: 'ok', raw: r.raw } : (r.status === 'absent' ? { status: 'absent' } : undefined);
      const saveOpts = prior ? { seen: true, prior } : { seen: true };
      if (fsp && typeof fsp.rename === 'function') await saveAsync(next, saveOpts);
      else save(next, saveOpts);
      return normalize(next);
    });
  }

  function exists() {
    if (typeof fs.existsSync === 'function') return fs.existsSync(file);
    const r = read.readOne(fs, file);
    return r.kind !== 'absent';
  }

  function signature() {
    if (typeof fs.statSync !== 'function') return null;
    try {
      const st = fs.statSync(file, { bigint: true });
      if (!st || typeof st.ino !== 'bigint' || typeof st.mtimeNs !== 'bigint' || typeof st.ctimeNs !== 'bigint') return null;
      return writeGen + ':' + st.dev + ':' + st.ino + ':' + st.size + ':' + st.mtimeNs + ':' + st.ctimeNs;
    } catch (e) {
      if (!e || e.code !== 'ENOENT') failNote(tag + '.signature', e);
      return null;
    }
  }

  return { file, load, readTagged, save, saveAsync, update, exists, signature, mutex };
}

function createJsonlLedger(opts) {
  const o = opts || {};
  const fs = o.fs;
  const fsp = o.fsp || (fs && fs.promises) || null;
  const hasCustomSyncWriter = typeof o.writeDurable === 'function' && typeof o.writeDurableAsync !== 'function';
  const pathMod = o.path;
  const file = String(o.file || '');
  if (!fs || typeof fs.readFileSync !== 'function') throw new Error('createJsonlLedger: injected fs is required');
  if (!file) throw new Error('createJsonlLedger: file path is required');

  const tag = String(o.tag || 'jsonl-ledger');
  const maxEntries = Number.isInteger(o.maxEntries) && o.maxEntries > 0 ? o.maxEntries : 0;
  const parseLine = typeof o.parse === 'function' ? o.parse : (line => JSON.parse(line));
  const serializeEntry = typeof o.serialize === 'function' ? o.serialize : (entry => JSON.stringify(entry));
  const writeDurable = typeof o.writeDurable === 'function' ? o.writeDurable : writeAtomic;
  const writeDurableAsync = typeof o.writeDurableAsync === 'function' ? o.writeDurableAsync : writeAtomicAsync;
  const mutex = o.mutex || makeLocalMutex();

  function parseLines(raw) {
    const out = [];
    let corruptLines = 0;
    const lines = String(raw || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const parsed = parseLine(line);
        if (parsed !== undefined) out.push(parsed);
      } catch (e) {
        corruptLines++;
        failNote(tag + '.parseLine', e);
      }
    }
    return { entries: out, corruptLines };
  }

  function readAll(readOpts) {
    const ro = readOpts || {};
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return ro.withStats ? { entries: [], corruptLines: 0 } : [];
      failNote(tag + '.read', e);
      throw e;
    }
    const res = parseLines(raw);
    let entries = res.entries;
    if (typeof ro.filter === 'function') entries = entries.filter(ro.filter);
    if (Number.isInteger(ro.limit) && ro.limit > 0 && entries.length > ro.limit) {
      entries = entries.slice(entries.length - ro.limit);
    }
    return ro.withStats ? { entries, corruptLines: res.corruptLines } : entries;
  }

  function formatBody(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const trimmed = (maxEntries > 0 && list.length > maxEntries) ? list.slice(list.length - maxEntries) : list;
    return trimmed.length ? trimmed.map(serializeEntry).join('\n') + '\n' : '';
  }

  function append(entry) {
    ensureParentDirSync(fs, pathMod, file, tag);
    const line = serializeEntry(entry) + '\n';
    fs.appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
  }

  function appendAsync(entry) {
    return mutex.run(file, async () => {
      const line = serializeEntry(entry) + '\n';
      if (fsp && typeof fsp.appendFile === 'function') {
        await ensureParentDirAsync(fsp, fs, pathMod, file, tag);
        await fsp.appendFile(file, line, { encoding: 'utf8', mode: 0o600 });
      } else {
        append(entry);
      }
    });
  }

  function compact(entries) {
    ensureParentDirSync(fs, pathMod, file, tag);
    const body = formatBody(entries !== undefined ? entries : readAll());
    writeDurable({ fs, path: pathMod }, file, body);
  }

  function compactAsync(entries) {
    return mutex.run(file, async () => {
      const body = formatBody(entries !== undefined ? entries : readAll());
      if (!hasCustomSyncWriter && fsp && typeof fsp.rename === 'function') {
        await ensureParentDirAsync(fsp, fs, pathMod, file, tag);
        await writeDurableAsync({ fs, fsp, path: pathMod }, file, body);
      } else {
        compact(entries);
      }
    });
  }

  return { file, append, appendAsync, readAll, compact, compactAsync, mutex };
}

module.exports = { createJsonStore, createJsonlLedger, makeLocalMutex };
