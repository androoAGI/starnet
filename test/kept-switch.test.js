'use strict';
/* node test/kept-switch.test.js: sidecar/kept-switch.js against every state of a switch's file and its copy (12-24). The rule: an on/off that a
   person set is given back as it was, or the careful side is taken and said; it is never turned round. (The real station: switch-damage.http.test.js) */
const A = require('./_assert.js');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const persist = require('../sidecar/persist/index.js');
const { host } = require('../sidecar/kept-switch.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-kept-')), file = path.join(dir, 'halt.json'), bak = file + '.bak';
const issues = []; let refuse = () => false;
const writeDurable = (deps, target, text) => { if (refuse(target)) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); persist.writeAtomic(deps, target, text); };
const quarantine = persist.host({ fs, path, writeDurable }).quarantineCorrupt;
const open = (disk = fs) => host({ fs: disk, path, writeDurable, quarantine, onIssue: (what, e) => issues.push(what + ' ' + (e.code || e.message)) }).keptSwitch(file, 'halted', true, 'E-STOP');
const say = s => [s.on, s.lost, s.set], clear = () => { for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true }); issues.length = 0; refuse = () => false; };
const json = f => JSON.parse(fs.readFileSync(f, 'utf8')), warn = console.warn, error = console.error;

const CASES = {   // the file: what is found in it
  'cut off': f => fs.writeFileSync(f, '{"version":1,"hal'), 'filled with zeros': f => fs.writeFileSync(f, Buffer.alloc(40)), 'empty': f => fs.writeFileSync(f, ''),
  'without the switch in it': f => fs.writeFileSync(f, '{}'), 'gone': f => fs.rmSync(f, { force: true })
};
try {
  console.warn = console.error = () => {};
  A.eq([say(open()), fs.readdirSync(dir)], [[false, false, false], []], 'never used: not set, and no file is made');
  for (const last of [true, false]) for (const [name, damage] of Object.entries(CASES)) {
    const label = 'last press ' + last + ', file ' + name;
    clear(); let s = open(); s.save(!last); s.save(last, { at: 7 });
    A.eq([json(file), json(bak)], [{ version: 1, halted: last, at: 7 }, { version: 1, halted: last, at: 7, copy: true }], label + ': the copy holds the same press, and says that it is a copy');
    damage(file);
    A.eq([say(open()), say(open()), json(file).halted], [[last, false, true], [last, false, true], last], label + ': given back, at the second start too');
    // the copy of an older StarNet: the press before the last one, without the mark
    damage(file); fs.writeFileSync(bak, JSON.stringify({ version: 1, halted: !last }));
    A.eq([say(open()), say(open())], [[true, true, true], [true, true, true]], label + ', older copy: the careful side, said at both starts');
    s = open(); s.save(false);
    A.eq([say(s), say(open())], [[false, false, true], [false, false, true]], label + ': one press puts it right for good');
    if (name === 'gone') continue;   // nothing at all is left: that is a switch nobody ever set
    damage(file); damage(bak);
    A.eq([say(open()), say(open())], [[true, true, true], [true, true, true]], label + ', copy too: the careful side, said at both starts');
  }

  clear(); open().save(true); fs.rmSync(bak); open();
  A.eq(json(bak), { version: 1, halted: true, copy: true }, 'a file without a copy (an older StarNet) gets one at the next start');
  fs.writeFileSync(bak, JSON.stringify({ version: 1, halted: false, copy: true })); open();
  A.eq(json(bak).halted, true, 'and a copy that differs from its file is written again: the file that reads is right');

  clear(); open().save(true); refuse = f => f === bak; let s = open(); s.save(false);
  A.eq([say(s), fs.existsSync(bak), issues], [[false, false, true], false, ['copy ENOSPC']], 'the copy cannot be written: the press stands, and no copy is left that says the opposite');
  clear(); s = open(); s.save(true); refuse = f => f === file; let threw = '';
  try { s.save(false); } catch (e) { threw = e.message; }
  A.ok(/^E-STOP durable read-back failed: /.test(threw), 'the file cannot be written: the press is refused');
  A.eq([say(s), json(file).halted, fs.existsSync(bak)], [[true, false, true], true, false], 'and neither the switch, nor its file, nor a copy says otherwise');

  clear(); open().save(true); fs.writeFileSync(file, 'x'); fs.rmSync(bak); refuse = () => true;
  A.eq([say(open()), say((refuse = () => false, open()))], [[true, true, true], [true, true, true]], 'what was found out cannot be written back: the next start finds it out again');

  // a file that is only locked now
  clear(); open().save(false); const before = fs.readFileSync(file, 'utf8');
  const locked = name => Object.assign({}, fs, { readFileSync: (f, ...a) => { if (name.includes(f)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fs.readFileSync(f, ...a); } });
  A.eq(say(open(locked([file]))), [false, false, true], 'the file is locked: its copy is used');
  A.eq([say(open(locked([file, bak]))), fs.readFileSync(file, 'utf8') === before, say(open())], [[true, true, true], true, [false, false, true]], 'both are locked: the careful side for this start only, and the file is left as it is');
  /* LOCKED FOR A MOMENT at the first start after 0.16.0, whose copy has no mark: one refused read was an E-STOP that nobody pressed */
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) for (const last of [true, false]) {
    clear(); fs.writeFileSync(file, JSON.stringify({ version: 1, halted: last })); fs.writeFileSync(bak, JSON.stringify({ version: 1, halted: !last }));
    const start = times => { const waits = [];
      const disk = Object.assign({}, fs, { readFileSync: (f, ...a) => { if (f === file && times-- > 0) throw Object.assign(new Error('locked'), { code }); return fs.readFileSync(f, ...a); } });
      const s = host({ fs: disk, path, writeDurable, quarantine, onIssue: (what, e) => issues.push(what + ' ' + (e.code || e.message)), pause: ms => waits.push(ms) }).keptSwitch(file, 'halted', true, 'E-STOP');
      return [say(s), waits]; };
    const label = code + ', last press ' + last;
    A.eq(start(9), [[true, true, true], [20, 80, 200]], label + ': a file that stays locked is waited for 0.3 s, then the careful side is taken');
    A.eq(json(file), { version: 1, halted: last }, label + ': and it is left as it is');
    for (const n of [3, 1]) A.eq(start(n)[0], [last, false, true], label + ', refused ' + n + ' times: what was set');
    A.eq(start(0), [[last, false, true], []], label + ': a file that reads is not waited for');
  }
  clear(); const none = []; host({ fs, path, writeDurable, quarantine, onIssue() {}, pause: ms => none.push(ms) }).keptSwitch(file, 'halted', true, 'E-STOP'); fs.writeFileSync(file, '{');
  host({ fs, path, writeDurable, quarantine, onIssue() {}, pause: ms => none.push(ms) }).keptSwitch(file, 'halted', true, 'E-STOP');
  A.eq(none, [], 'neither is one that is not there or is damaged');
} finally { console.warn = warn; console.error = error; fs.rmSync(dir, { recursive: true, force: true }); }
A.report('kept-switch.test');
