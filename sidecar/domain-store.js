/* sidecar/domain-store.js — versioned, normalized domain state over the crash-safe JSON primitive.

   This is for ordinary non-secret single-document state. Credential stores keep their stricter bespoke proof
   predicates, and append-only/transactional stores keep their own formats. Each read reports provenance; each
   write normalizes, writes durably, then reads back and verifies the decoded value before returning success. */
'use strict';

const { createJsonStore } = require('./persist/json-store.js');
const { badCopies, readPatient } = require('./persist/read.js');

function clone(value) {
  if (value == null || typeof value !== 'object') return value;
  return JSON.parse(JSON.stringify(value));
}

function sameValue(a, b) {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; }
}

function makeDomainStore(options) {
  const opts = options || {};
  if (!opts.fs || typeof opts.fs.readFileSync !== 'function') throw new Error('domain-store: fs is required');
  if (!opts.path || typeof opts.path.dirname !== 'function') throw new Error('domain-store: path is required');
  if (!opts.file) throw new Error('domain-store: file is required');
  const fs = opts.fs;
  const path = opts.path;
  const file = opts.file;
  const version = Math.max(1, Number(opts.version) || 1);
  const defaults = typeof opts.defaults === 'function' ? opts.defaults : () => clone(opts.defaults);
  const normalize = typeof opts.normalize === 'function' ? opts.normalize : value => value;
  const decode = typeof opts.decode === 'function' ? opts.decode : envelope => envelope && envelope.value;
  const encode = typeof opts.encode === 'function' ? opts.encode : value => ({ value });
  const migrate = typeof opts.migrate === 'function' ? opts.migrate : envelope => envelope;
  const onIssue = typeof opts.onIssue === 'function' ? opts.onIssue : () => {};
  const store = createJsonStore({
    fs, path, file, tag: 'domain-store',
    writeDurable: opts.writeDurable,
    quarantineOnRead: false,
    defaults: () => null,
    normalize: v => v
  });

  function defaultValue() { return normalize(defaults()); }
  /* twin: THE BACKUP HOLDS THE VALUE IN FORCE (spending limits, 12-24). The primitive's backup is the save BEFORE this one, so a value saved
     once had none, and a damaged file gave back nothing or an older limit. The same envelope is written once more: both copies then hold it. */
  function twinned(envelope) {
    if (!opts.twin) return;
    try { store.save(envelope); } catch (error) { onIssue('unbacked', { file, error }); }
  }
  const textOf = target => { try { return fs.readFileSync(target, 'utf8'); } catch (_) { return null; } };   // null = not there, or not readable
  // a damaged copy moved aside (persist/names.js <file>.corrupt-<n>): with no main and no backup it is all that says a value was saved here
  const movedAside = () => { try { return fs.readdirSync(path.dirname(file)).some(name => name.startsWith(path.basename(file) + '.corrupt-')); } catch (_) { return false; } };

  function decodeEnvelope(envelope) {
    const fromVersion = Math.max(0, Number(envelope && envelope.version) || 0);
    const migrated = fromVersion === version ? envelope : migrate(envelope, fromVersion, version);
    const decoded = decode(migrated, version);
    if (decoded === undefined) throw new Error('domain-store: decoded value is undefined');
    return normalize(decoded);
  }

  function load() {
    if (opts.pause) readPatient(fs, file, opts.pause);   // a file locked for a moment is waited for (spending limits, 12-24), before a read that counts as lost
    const read = store.readTagged();
    // lost: a value was saved here and cannot be read, and nothing was saved since. The defaults stand in for it, and the caller must say so.
    // bad: the damaged files of a corrupt or recovered read, for a caller that moves them aside itself (index.js lineJobsMend)
    if (read.status === 'absent') return Object.assign({ value: defaultValue(), status: 'absent', version }, movedAside() ? { lost: true } : {});
    if (read.status !== 'ok' && read.status !== 'recovered') {
      onIssue(read.status, { file, read });
      return Object.assign({ value: defaultValue(), status: read.status, version, error: read.err, lost: true }, read.status === 'corrupt' ? { bad: badCopies(file, read) } : {});
    }
    try {
      const value = decodeEnvelope(read.value);
      if (read.status === 'recovered') onIssue('recovered', { file, read });
      if (opts.twin && (read.status === 'recovered' || textOf(file) !== textOf(file + '.bak'))) twinned(read.value);   // two copies again
      return Object.assign({ value, status: read.status, version }, read.status === 'recovered' ? { bad: badCopies(file, read) } : {});
    } catch (error) {
      onIssue('invalid', { file, read, error });
      return { value: defaultValue(), status: 'invalid', version, error, lost: true };
    }
  }

  function save(value) {
    const normalized = normalize(value);
    const body = encode(normalized, version);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('domain-store: encode must return an object envelope');
    const envelope = Object.assign({}, body, { version });
    store.save(envelope);
    const readBack = store.readTagged();
    if (readBack.status !== 'ok' && readBack.status !== 'recovered') {
      const error = new Error('domain-store: read-back failed for ' + file + ' (' + readBack.status + ')');
      error.code = 'EDOMAIN_READBACK';
      throw error;
    }
    let proven;
    try { proven = decodeEnvelope(readBack.value); } catch (_) { proven = undefined; }
    if (!sameValue(proven, normalized)) {
      const error = new Error('domain-store: read-back did not prove normalized value for ' + file);
      error.code = 'EDOMAIN_UNPROVEN';
      throw error;
    }
    twinned(envelope);
    return { ok: true, value: normalized, version };
  }

  function remove() {
    for (const target of [file, file + '.bak']) {
      try { fs.unlinkSync(target); } catch (error) { if (!error || error.code !== 'ENOENT') throw error; }
    }
  }

  return { file, version, load, save, remove };
}

module.exports = { makeDomainStore };
