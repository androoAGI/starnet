'use strict';
/* test/helpers/temp-dir.js — zero-dependency temp directory & isolated-HOME kit for StarNet tests.

   Exports:
     - makeTempDir(prefix)             -> absolute path to a fresh temp directory under os.tmpdir()
     - removeTempDir(dir, opts)        -> recursively removes dir with bounded Windows EBUSY/EPERM retry
     - withTempDir(prefix, fn)         -> creates a temp dir, runs fn(dir) (sync or async), always cleans up
     - makeIsolatedHome(prefix, extra) -> { dir, env, cleanup } isolating HOME, USERPROFILE, APPDATA,
                                          LOCALAPPDATA, XDG_CONFIG_HOME, and XDG_DATA_HOME inside dir */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EMFILE', 'ENFILE', 'EACCES']);
const SLEEP_CELL = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;

function sleepSync(ms) {
  const wait = Math.max(0, Math.floor(Number(ms) || 0));
  if (wait <= 0) return;
  if (SLEEP_CELL) {
    Atomics.wait(SLEEP_CELL, 0, 0, wait);
    return;
  }
  const end = Date.now() + wait;
  while (Date.now() < end) { /* bounded fallback when SharedArrayBuffer is unavailable */ }
}

function normalizePrefix(prefix) {
  const raw = prefix === undefined || prefix === null || prefix === '' ? 'starnet-test-' : String(prefix);
  const safe = raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
  return /[-_]$/.test(safe) ? safe : safe + '-';
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), normalizePrefix(prefix)));
}

function removeTempDir(dir, opts) {
  if (!dir) return true;
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxAttempts = Math.max(1, Math.min(20, Number(options.maxAttempts) || 8));
  const baseDelayMs = Math.max(0, Math.min(250, options.delayMs === undefined ? 25 : Number(options.delayMs)));
  const rmSync = typeof options._rmSync === 'function' ? options._rmSync : fs.rmSync;
  const sleep = typeof options._sleep === 'function' ? options._sleep : sleepSync;

  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return true;
    } catch (err) {
      lastErr = err;
      const code = err && err.code;
      if (code === 'ENOENT') return true;
      if (!RETRY_CODES.has(code) || attempt >= maxAttempts) break;
      sleep(Math.min(250, baseDelayMs * attempt));
    }
  }
  if (options.ignoreErrors) return false;
  throw lastErr;
}

function withTempDir(prefixOrFn, maybeFn) {
  const hasPrefix = typeof prefixOrFn !== 'function';
  const prefix = hasPrefix ? prefixOrFn : 'starnet-test-';
  const fn = hasPrefix ? maybeFn : prefixOrFn;
  if (typeof fn !== 'function') {
    throw new TypeError('withTempDir requires a callback function');
  }

  const dir = makeTempDir(prefix);
  let result;
  try {
    result = fn(dir);
  } catch (err) {
    removeTempDir(dir, { ignoreErrors: true });
    throw err;
  }

  if (result && typeof result.then === 'function') {
    return Promise.resolve(result).then(
      value => {
        removeTempDir(dir);
        return value;
      },
      err => {
        removeTempDir(dir, { ignoreErrors: true });
        throw err;
      }
    );
  }

  removeTempDir(dir);
  return result;
}

function makeIsolatedHome(prefix, extraEnv) {
  const dir = makeTempDir(prefix || 'starnet-home-');
  const appdata = path.join(dir, 'AppData', 'Roaming');
  const localAppData = path.join(dir, 'AppData', 'Local');
  const xdgConfig = path.join(dir, '.config');
  const xdgData = path.join(dir, '.local', 'share');

  fs.mkdirSync(appdata, { recursive: true });
  fs.mkdirSync(localAppData, { recursive: true });
  fs.mkdirSync(xdgConfig, { recursive: true });
  fs.mkdirSync(xdgData, { recursive: true });

  const env = Object.assign({}, process.env, {
    HOME: dir,
    USERPROFILE: dir,
    APPDATA: appdata,
    LOCALAPPDATA: localAppData,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_DATA_HOME: xdgData
  }, extraEnv && typeof extraEnv === 'object' ? extraEnv : null);

  let cleaned = false;
  function cleanup(opts) {
    if (cleaned && !fs.existsSync(dir)) return true;
    cleaned = true;
    return removeTempDir(dir, opts);
  }

  return { dir, env, cleanup };
}

module.exports = {
  makeTempDir,
  removeTempDir,
  withTempDir,
  makeIsolatedHome
};
