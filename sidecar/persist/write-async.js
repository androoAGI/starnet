/* sidecar/persist/write-async.js — writeAtomicAsync: non-blocking crash-safe atomic + durable replace.

   Wave 2H architectural foundation: mirrors sidecar/persist/write.js (writeAtomic) using fs.promises
   (FileHandle.writeFile -> FileHandle.datasync -> FileHandle.close -> rename) so hot-path store writes
   never stall the Node event loop with synchronous fsyncSync while SSE streams or HTTP routes are active.

   Guarantees:
     1. Per-PID + random nonce temp name via names.tempFor(file, pid, nonce) with 0o600 private mode.
     2. Durability barrier (datasync / sync) strictly BEFORE rename.
     3. Windows transient lock resilience: retries rename on EPERM/EBUSY/EACCES with bounded async backoff.
     4. Failure cleanup: any error after temp creation unlinks the temp before rethrowing (never leaks temps).
     5. Best-effort POSIX directory fsync (cached unsupported on EPERM/EISDIR, e.g. Windows).
     6. Pure injected I/O (no ambient clock or Math.random). */
'use strict';

const names = require('./names.js');
const { sweep } = require('./write.js');
const { note: failNote } = require('../failopen.js');

const RETRYABLE_RENAME = new Set(['EPERM', 'EBUSY', 'EACCES']);
const DEFAULT_RETRY_DELAYS_MS = Object.freeze([15, 30, 60, 120]);

let dirSyncUnsupported = new WeakSet();

function defaultNonce() {
  try { return require('node:crypto').randomBytes(6).toString('hex'); }
  catch (e) {
    failNote('persist.async.nonce', e);
    return 'x';
  }
}

function defaultSleep(ms) {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    if (t && typeof t.unref === 'function') t.unref();
  });
}

async function removeTempAsync(fsp, tmp) {
  if (!fsp || typeof fsp.unlink !== 'function') return;
  try { await fsp.unlink(tmp); }
  catch (e) { if (!e || e.code !== 'ENOENT') failNote('persist.async.temp', e); }
}

async function syncDirAsync(fsp, pathMod, file) {
  if (!fsp || typeof fsp.open !== 'function' || !pathMod || typeof pathMod.dirname !== 'function') return;
  if (dirSyncUnsupported.has(fsp)) return;
  let dfh = null;
  try {
    dfh = await fsp.open(pathMod.dirname(file), 'r');
    if (typeof dfh.sync === 'function') await dfh.sync();
  } catch (e) {
    const code = e && e.code;
    if (code === 'EPERM' || code === 'EISDIR') dirSyncUnsupported.add(fsp);
    else if (code !== 'ENOENT' && code !== 'ENOTDIR') failNote('persist.async.dirsync', e);
  } finally {
    if (dfh != null) {
      try { await dfh.close(); } catch (e) { failNote('persist.async.dirclose', e); }
    }
  }
}

async function renameWithRetry(fsp, tmp, file, delays, sleepFn) {
  let attempt = 0;
  for (;;) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      const code = e && e.code;
      if (!RETRYABLE_RENAME.has(code) || attempt >= delays.length) throw e;
      await sleepFn(delays[attempt]);
      attempt++;
    }
  }
}

async function writeAtomicAsync(deps, file, data) {
  const d = deps || {};
  const fsp = d.fsp || (d.fs && d.fs.promises);
  const pathMod = d.path;
  if (!fsp || typeof fsp.rename !== 'function') {
    throw new Error('writeAtomicAsync: an injected fsp (fs.promises) with rename is required');
  }
  const nonce = (typeof d.randomTmpId === 'function') ? d.randomTmpId() : defaultNonce();
  const pid = Number.isInteger(d.pid) && d.pid > 0 ? d.pid : process.pid;
  const tmp = names.tempFor(file, pid, nonce);
  const mode = Number.isInteger(d.mode) ? d.mode : 0o600;
  const delays = Array.isArray(d.retryDelaysMs) ? d.retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;
  const sleepFn = typeof d.sleep === 'function' ? d.sleep : defaultSleep;

  const canHandle = typeof fsp.open === 'function';
  let tmpExists = false;
  try {
    if (canHandle) {
      let fh = null;
      try {
        fh = await fsp.open(tmp, 'w', mode);
        tmpExists = true;
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
        let offset = 0;
        while (offset < bytes.length) {
          const res = await fh.write(bytes, offset, bytes.length - offset);
          const wrote = (res && typeof res === 'object') ? res.bytesWritten : res;
          if (!Number.isInteger(wrote) || wrote <= 0 || wrote > bytes.length - offset) {
            const err = new Error('writeAtomicAsync: short write made no valid progress (' + wrote + '/' + (bytes.length - offset) + ' bytes)');
            err.code = 'ESHORTWRITE';
            throw err;
          }
          offset += wrote;
        }
        if (typeof fh.datasync === 'function') await fh.datasync();
        else if (typeof fh.sync === 'function') await fh.sync();
      } finally {
        if (fh != null) {
          try { await fh.close(); } catch (e) { failNote('persist.async.close', e); }
        }
      }
    } else if (typeof fsp.writeFile === 'function') {
      tmpExists = true;
      await fsp.writeFile(tmp, data, { mode });
    } else {
      throw new Error('writeAtomicAsync: fsp requires open or writeFile');
    }
    await renameWithRetry(fsp, tmp, file, delays, sleepFn);
  } catch (e) {
    if (tmpExists) await removeTempAsync(fsp, tmp);
    throw e;
  }

  if (canHandle) await syncDirAsync(fsp, pathMod, file);
  if (d.fs) {
    try { sweep({ fs: d.fs, path: pathMod }, file); } catch (e) { failNote('persist.async.sweep', e); }
  }
}

function _resetForTests() {
  dirSyncUnsupported = new WeakSet();
}

module.exports = { writeAtomicAsync, syncDirAsync, DEFAULT_RETRY_DELAYS_MS, _resetForTests };
