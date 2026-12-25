'use strict';
/* kept-switch.js: AN ON/OFF THAT A PERSON SET, KEPT SO THAT A DAMAGED FILE NEVER TURNS IT ROUND (12-24).

   The general store keeps as <file>.bak the save BEFORE the last one. For a switch that is the opposite: a damaged cron.halt.json gave back
   "not stopped" and every schedule ran again after an E-STOP; a damaged cron.armed.json turned scheduling back on that a person had turned off.

   So the copy is written with the SAME value, and it says of itself that it is one (copy: true). It is written first: whatever is cut off
   between the two writes, no copy holds an older value than its file. A .bak without that mark is the older kind and is never believed.

   What a load finds:
     the file reads                      its value; its copy is made if it is not there yet
     the file does not, a marked copy does   the copy's value, and the file is written again
     neither, but something was saved    the CAREFUL value (stopped, or off), lost: true. That is written too, with unread: true, so the next
                                         start says the same. The next save by a person ends it.
     nothing was ever saved here         set: false, and the caller's own default
   A file that is only locked now is read again for a moment (persist/read.js readPatient) and is not written over: the next start reads it.
   Damaged bytes are moved aside, never deleted.

   host({ fs, path, writeDurable, quarantine(file, tag), onIssue(what, error), pause(ms) }) -> { keptFile, keptSwitch }
   keptFile({ file, what, valid(value), careful(old|null) }) -> { value, lost, set, save(value) }   save throws when it is not proven on disk
   keptSwitch(file, field, careful, what) -> { on, lost, set, save(on, more) } */
const { readOne, readPatient, isBad } = require('./persist/index.js');
const { saveJsonVerified } = require('./durable-store.js');

function host(deps) {
  const { fs, path, writeDurable, quarantine, onIssue, pause } = deps;
  const write = (target, value) => writeDurable({ fs, path }, target, JSON.stringify(value));

  function keptFile({ file, what, valid, careful }) {
    const bak = file + '.bak', tag = path.basename(file, '.json');
    const usable = read => read.kind === 'ok' && !!read.value && typeof read.value === 'object' && valid(read.value) === true;
    const marked = read => usable(read) && read.value.copy === true;
    const plain = value => { const out = Object.assign({}, value); delete out.copy; return out; };
    // without a copy a damaged file leads to the careful value, so none is better than one that says something else
    const dropCopy = () => { try { fs.unlinkSync(bak); return true; } catch (e) { return e.code === 'ENOENT'; } };

    function put(value) {
      try { write(bak, Object.assign({}, value, { copy: true })); }
      catch (e) { if (!dropCopy()) throw e; onIssue('copy', e); }
      try { write(file, value); } catch (e) { dropCopy(); throw e; }
    }
    const movedAside = () => fs.readdirSync(path.dirname(file)).some(name => name.startsWith(path.basename(file) + '.corrupt-'));

    function load() {
      const main = readPatient(fs, file, pause), copy = readOne(fs, bak);
      if (usable(main)) {
        const value = plain(main.value);
        if (!marked(copy) || JSON.stringify(plain(copy.value)) !== JSON.stringify(value)) {
          try { write(bak, Object.assign({}, value, { copy: true })); } catch (e) { dropCopy(); onIssue('copy', e); }
        }
        return { value, lost: value.unread === true, set: true };
      }
      if (main.kind === 'absent' && copy.kind === 'absent' && !movedAside()) return { value: null, lost: false, set: false };
      const trusted = marked(copy), value = trusted ? plain(copy.value) : Object.assign({}, careful(usable(copy) ? plain(copy.value) : null), { unread: true });
      console.warn('[' + tag + '] the saved ' + what + ' could not be read: ' + (trusted ? 'its copy holds the same value and is used.' : 'no copy can be trusted, so the careful side is taken until it is set again.'));
      if (main.kind !== 'unreadable') {
        if (isBad(main.kind)) quarantine(file, tag);
        try { put(value); } catch (e) { onIssue('restore', e); }
      }
      return { value, lost: value.unread === true, set: true };
    }

    let now;
    try { now = load(); }
    catch (e) { onIssue('load', e); now = { value: Object.assign({}, careful(null), { unread: true }), lost: true, set: true }; }
    return {
      get value() { return now.value; }, get lost() { return now.lost; }, get set() { return now.set; },
      save(value) {
        const done = saveJsonVerified({ save: () => put(value), load: () => readOne(fs, file).value, proof: got => JSON.stringify(got) === JSON.stringify(value) });
        if (!done.ok) throw new Error(what + ' durable read-back failed: ' + done.error);
        now = { value, lost: value.unread === true, set: true };
      }
    };
  }

  function keptSwitch(file, field, careful, what) {
    const kept = keptFile({ file, what, valid: value => typeof value[field] === 'boolean', careful: () => ({ version: 1, [field]: careful }) });
    return {
      get on() { return !!kept.value && kept.value[field] === true; }, get lost() { return kept.lost; }, get set() { return kept.set; },
      save: (on, more) => kept.save(Object.assign({ version: 1, [field]: on === true }, more))
    };
  }
  return { keptFile, keptSwitch };
}

module.exports = { host };
