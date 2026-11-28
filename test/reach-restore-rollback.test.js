/* node test/reach-restore-rollback.test.js — THE ONE-TIME REACH RESTORE STAYS ONE-TIME ACROSS A SESSION ON 0.15.4.

   0.15.5 moves every agent held at Full Access on TRUSTED PROJECT to THIS COMPUTER, once per roster (sidecar/index.js
   restoreFullAccessReach), and promises that the fence stays a choice: TRUSTED PROJECT picked in the dossier afterwards
   keeps the agent to its project folders from then on. Its record (reachRestored) lived only inside agent.roster.json.
   0.15.4 knows nothing of it and writes the roster without it, so one session of 0.15.4 on the same data folder (a
   rollback, a reinstall) dropped the record, and the next 0.15.5 boot ran the restore a second time: the agent the
   Commander had fenced on purpose went back to THIS COMPUTER (the 0.15.5 regression hunt, 2026-11-27, run on both trees).

   The record now has a second copy in a file of its own (agent.roster.reach.json), which no older build writes; the
   restore is done when EITHER says so, and the roster gets its marker back at its next save.

   What this runs (no child process, no HTTP): the SHIPPED roster code, lifted out of sidecar/index.js as text (the roster
   state and its functions as one slice, and restoreFullAccessReach by name) and run as index.js runs it at boot, over
   REAL files in a temp folder, through the real store helpers (sidecar/persist host) and the real seal
   (sidecar/authority-seal.js), keyed like the desktop app or with no key like a bare station. "A session of 0.15.4" opens
   the roster under the same seal and saves the envelope v0.15.4's saveAgentRoster wrote: { version, updatedAt, agents }.
   The booted proof of the restore itself is test/reach-restore.http.test.js.

     1. the first boot restores FORGE once and writes both records; a second boot does nothing;
     2. re-fenced, then a session of 0.15.4, then this build again: FORGE stays on TRUSTED PROJECT (sealed and bare);
     3. a station the earlier candidate build already restored (marker, no second copy) gets the second copy at boot;
     4. a station born on this build writes the second copy with its first roster, and nothing before it is founded;
     5. a second copy that cannot be parsed still counts (only this build writes that file, and only to say done);
     6. with neither record a roster reads as never restored and is restored once (a 0.15.4 backup put in a new folder);
     7. the second copy is no station data to the station record, and rides a recovery bundle like any plain store;
     8. a StarNet with no key over a workspace the app sealed leaves the restore to the app's next keyed boot. It used to
        save THIS COMPUTER unsealed there, and the keyed boot then dropped the agent's reach to Station Gear for good. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { readSidecarIndex } = require('./helpers/source.js');
const S = require('../sidecar/authority-seal.js');
const Persist = require('../sidecar/persist/index.js');
const executionProfiles = require('../sidecar/execution-profiles.js');
const stationRecord = require('../sidecar/station-record.js');
const stationRecovery = require('../sidecar/station-recovery.js');
const { writeFileDurable } = require('../sidecar/durable-write.js');

// ---- the shipped code, as text (index.js itself: these are its own module-scope declarations) ----
const IDX = readSidecarIndex();
const from = IDX.indexOf('const agentRoster = new Map();'), to = IDX.indexOf('\nloadAgentRoster();\n');
A.ok(from > 0 && to > from && to - from < 30000, 'setup: lifted the roster state and its functions from index.js (' + (to - from) + ' chars)');
const ROSTER_SRC = IDX.slice(from, to);
for (const name of ['function replaceAgentRoster(list)', 'function loadAgentRoster()', 'function saveAgentRoster(updatedAt)', 'function persistAgentFullAccess(agentId)'])
  A.ok(ROSTER_SRC.includes(name), 'setup: the slice holds ' + name);
const RESTORE = A.fnBody(IDX, '(function restoreFullAccessReach() {');
A.ok(RESTORE.startsWith('(function restoreFullAccessReach() {') && RESTORE.length > 300 && RESTORE.length < 4000, 'setup: lifted the shipped restoreFullAccessReach (' + RESTORE.length + ' chars)');
A.ok(IDX.indexOf('\nloadAgentRoster();\n') < IDX.indexOf('(function restoreFullAccessReach() {'), 'setup: index.js loads the roster, then runs the restore');
// strict, as index.js is: an identifier the lifted code uses and nothing declares throws here too
const makeProcess = new Function('fs', 'path', 'WORKSPACES', 'readResilient', 'loadResilient', 'saveResilient', 'authoritySeal', 'authoritySealMod',
  'executionProfiles', 'executionEnvironment', 'normalizeProviderId', 'stationLife', 'failNote', 'console', 'process',
  '"use strict";\n' + ROSTER_SRC + '\nreturn {\n'
  + '  boot() { loadAgentRoster();\n' + RESTORE + ')(); },\n'
  + '  save: saveAgentRoster, roster: agentRoster, giveFullAccess: persistAgentFullAccess,\n'
  + '  settle() { agentRosterReachPending = new Set(); },\n'
  + '  restored: () => agentRosterReachRestored, pending: () => [...agentRosterReachPending] };');

const KEY = require('node:crypto').createHash('sha256').update('reach-restore-rollback test key').digest();
const ROSTER = 'agent.roster.json', SECOND = 'agent.roster.reach.json';
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e && e.code === 'ENOENT') return undefined; throw e; } };
const stored = ws => readJson(path.join(ws, ROSTER)) || {};
const disk = (ws, id) => { const a = (stored(ws).agents || []).find(x => x.agentId === id) || {}; return [a.approvalMode, a.executionProfile]; };
const second = ws => { try { return readJson(path.join(ws, SECOND)); } catch (_) { return 'unparseable'; } };
const bytes = (ws, name) => { try { return fs.readFileSync(path.join(ws, name), 'utf8'); } catch (_) { return null; } };
const names = ws => fs.readdirSync(ws).sort();
const MOVED = /Full Access reaches the whole computer again/;
const temps = [];
const folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-rollback-')); temps.push(d); return d; };

// the stores and the seal one StarNet process holds over ws, wired as index.js wires them for the roster
function stores(ws, key) {
  Persist._resetForTests();   // a new process: the sweep memos and the unread mark are per process
  const host = Persist.host({ fs, path, writeDurable: writeFileDurable });
  const at = n => path.join(ws, n);
  const text = v => JSON.stringify(v, null, 2) + '\n';
  const lines = [];
  const seal = S.makeAuthoritySeal({ key: key || null, now: () => Date.now(),
    marker: { read: () => readJson(at(S.MARKER_NAME)), write: v => writeFileDurable({ fs, path }, at(S.MARKER_NAME), text(v)) },
    lastSealed: { read: n => readJson(at(n + S.LAST_SUFFIX)), write: (n, v) => writeFileDurable({ fs, path }, at(n + S.LAST_SUFFIX), text(v)),
      drop: n => { try { fs.unlinkSync(at(n + S.LAST_SUFFIX)); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; } } },
    current: n => readJson(at(n)),
    log: line => lines.push('[authority-seal] ' + line) });
  const boot = seal.boot([{ name: ROSTER, read: () => host.loadResilient(at(ROSTER), 'authority-seal'), write: v => { host.saveResilient(at(ROSTER), v); host.saveResilient(at(ROSTER), v); } }]);
  return { host, seal, lines, mode: boot.mode, reconciled: boot.reconciled || [] };
}
// one boot of THIS build over ws: the seal boot, loadAgentRoster, restoreFullAccessReach (life.founded false: no station yet)
function boot(ws, key, life) {
  const s = stores(ws, key);
  const proc = makeProcess(fs, path, ws, s.host.readResilient, s.host.loadResilient, s.host.saveResilient, s.seal, S, executionProfiles, { backendId: 'local' },
    v => String(v || '').trim() || null, { station: () => !life || life.founded !== false },
    (tag, e) => s.lines.push('failNote ' + tag + ': ' + ((e && e.message) || e)),
    { warn: (...a) => s.lines.push(a.join(' ')), error: (...a) => s.lines.push(a.join(' ')), log() {} }, { env: {} });
  proc.boot();
  return Object.assign(proc, { seal: s.seal, lines: s.lines, mode: s.mode, reconciled: s.reconciled, moved: () => s.lines.filter(l => MOVED.test(l)) });
}
// agent.roster.json as v0.15.4's saveAgentRoster wrote it: { version, updatedAt, agents }, sealed when that StarNet had the key
let clock = Date.now() - 86400000;
function write0154(ws, key, agents) {
  const s = stores(ws, key);
  s.host.saveResilient(path.join(ws, ROSTER), s.seal.seal(ROSTER, { version: 1, updatedAt: ++clock, agents }));
}
// one session of 0.15.4 over ws: it opens the roster under the same seal and saves it its own way, with what was changed there
function session0154(ws, key, change) {
  const s = stores(ws, key);
  const opened = s.seal.open(ROSTER, s.host.loadResilient(path.join(ws, ROSTER), 'roster'));
  A.ok(opened.ok && opened.value && Array.isArray(opened.value.agents), 'setup: 0.15.4 opens the roster this build saved (' + (opened.why || 'ok') + ')');
  const agents = opened.value.agents.map(a => Object.assign({}, a));
  if (change) change(agents);
  s.host.saveResilient(path.join(ws, ROSTER), s.seal.seal(ROSTER, { version: 1, updatedAt: Math.max(Number(opened.value.updatedAt) || 0, ++clock) + 1, agents }));
}
const row = (id, name, approvalMode, executionProfile) => ({ agentId: id, system: 'You are ' + name + '.', name, model: 'test/model', provider: 'openrouter',
  role: '', approvalMode, executionProfile, skills: [], reasoningEffort: null, track: '' });
const crew = () => [row('forge', 'FORGE', 'full', 'trusted-project'), row('atlas', 'ATLAS', 'full', 'this-computer'), row('asker', 'ASKER', 'ask', 'trusted-project')];
// what the dossier's reach pick does to the station's roster once the desk confirms it (handleRoster): the row, then one save
function pick(proc, id, profile) {
  proc.roster.set(id, Object.assign({}, proc.roster.get(id), { executionProfile: profile }));
  proc.settle();
  return proc.save(++clock + 86400000 * 2);
}

for (const [label, key] of [['sealed (the desktop app)', KEY], ['bare (no key)', null]]) {
  // ---- 1. the first boot restores once and writes both records; a second boot does nothing ----
  const ws = folder();
  write0154(ws, key, crew());
  A.eq([stored(ws).reachRestored, !!stored(ws).__seal, second(ws)], [undefined, !!key, undefined], label + ': the roster is as 0.15.4 left it (no record of a restore' + (key ? ', sealed' : '') + ')');
  const first = boot(ws, key);
  A.eq([disk(ws, 'forge'), disk(ws, 'atlas'), disk(ws, 'asker')], [['full', 'this-computer'], ['full', 'this-computer'], ['ask', 'trusted-project']], label + ': the first boot moves FORGE to THIS COMPUTER and nobody else');
  A.eq([first.moved().length, first.pending(), stored(ws).reachRestored, stored(ws).reachRestorePending], [1, ['forge'], 1, ['forge']], label + ': it says so once, and the roster records the restore and the page\'s pending copy');
  A.eq(second(ws), { version: 1, reachRestored: 1 }, label + ': the record has its second copy, in a file of its own');
  A.eq(!!stored(ws).__seal, !!key, label + ': the restored roster is ' + (key ? 'sealed' : 'plain, as a bare station writes it'));
  const rosterBytes = bytes(ws, ROSTER), secondBytes = bytes(ws, SECOND);
  const again = boot(ws, key);
  A.eq([again.moved().length, again.restored(), bytes(ws, ROSTER) === rosterBytes, bytes(ws, SECOND) === secondBytes], [0, true, true, true], label + ': a second boot moves nobody and writes neither file again');

  // ---- 2. re-fenced on this build, one session of 0.15.4, this build again: the fence stays ----
  A.ok(pick(again, 'forge', 'trusted-project'), label + ': TRUSTED PROJECT picked for FORGE in the dossier is saved');
  A.eq([disk(ws, 'forge'), stored(ws).reachRestored, stored(ws).reachRestorePending], [['full', 'trusted-project'], 1, undefined], label + ': FORGE is fenced by choice, and the roster still carries the record');
  session0154(ws, key);
  A.eq([disk(ws, 'forge'), stored(ws).reachRestored], [['full', 'trusted-project'], undefined], label + ': 0.15.4 saved the roster without the record (it does not know it)');
  A.eq(second(ws), { version: 1, reachRestored: 1 }, label + ': 0.15.4 never writes the second copy: it is still there');
  const back = boot(ws, key);
  A.eq([back.moved().length, back.roster.get('forge').executionProfile, disk(ws, 'forge'), back.pending()], [0, 'trusted-project', ['full', 'trusted-project'], []],
    label + ': back on this build the restore does NOT run again: FORGE stays on TRUSTED PROJECT, nothing is said, nothing is pending');
  A.eq([back.restored(), stored(ws).reachRestored], [true, undefined], label + ': the station counts the restore as done from the second copy (the roster file is untouched by the boot)');
  A.ok(back.save(++clock + 86400000 * 3), label + ': the next roster save succeeds');
  A.eq([stored(ws).reachRestored, disk(ws, 'forge'), !!stored(ws).__seal], [1, ['full', 'trusted-project'], !!key], label + ': and puts the roster\'s own marker back');
  // an agent 0.15.4 itself left on Full Access + TRUSTED PROJECT in that session is not moved either: the restore is once per roster
  session0154(ws, key, agents => { agents.find(a => a.agentId === 'asker').approvalMode = 'full'; });
  const later = boot(ws, key);
  A.eq([later.moved().length, later.roster.get('asker').executionProfile, later.roster.get('forge').executionProfile], [0, 'trusted-project', 'trusted-project'],
    label + ': a second session of 0.15.4 changes nothing about that (an agent given Full Access there stays where 0.15.4 left it)');

  // ---- 3. restored by the earlier candidate build: the marker, no second copy ----
  const cand = folder();
  write0154(cand, key, crew());
  boot(cand, key);
  fs.rmSync(path.join(cand, SECOND), { force: true });
  A.eq([stored(cand).reachRestored, second(cand)], [1, undefined], label + ': a station the candidate build restored has the marker and no second copy');
  const adopted = boot(cand, key);
  A.eq([adopted.moved().length, second(cand)], [0, { version: 1, reachRestored: 1 }], label + ': its next boot writes the second copy and moves nobody');
  pick(adopted, 'forge', 'trusted-project');
  session0154(cand, key);
  A.eq([boot(cand, key).moved().length, disk(cand, 'forge')], [0, ['full', 'trusted-project']], label + ': so a session of 0.15.4 after that does not bring the restore back either');

  // ---- 4. born on this build: nothing before a station is founded, both records with the first roster ----
  const born = folder(), life = { founded: false };
  const fresh = boot(born, key, life);
  A.eq([fresh.restored(), fresh.moved().length, names(born)], [true, 0, []], label + ': a folder with no roster runs no restore and gets no file');
  fresh.roster.set('agent', { system: '', name: 'NOVA', model: null, provider: null, role: '', approvalMode: 'ask', executionProfile: 'trusted-project', skills: [], reasoningEffort: null, track: '' });
  A.ok(fresh.save(++clock), label + ': a crew pushed before the station is founded is accepted');
  A.eq(names(born).filter(n => n === ROSTER || n === SECOND), [], label + ': and held: neither the roster nor the second copy is written before a founding');
  life.founded = true;
  A.ok(fresh.save(++clock), label + ': the founding save writes the crew');
  A.eq([stored(born).reachRestored, second(born)], [1, { version: 1, reachRestored: 1 }], label + ': with both records (a station born on this build needs no restore)');
  // Full Access turned on here takes THIS COMPUTER with it; the Commander then fences the agent on purpose
  A.ok(fresh.giveFullAccess('agent') && fresh.roster.get('agent').executionProfile === 'this-computer', label + ': Full Access given on this build reaches THIS COMPUTER');
  pick(fresh, 'agent', 'trusted-project');
  session0154(born, key);
  const reborn = boot(born, key);
  A.eq([reborn.moved().length, disk(born, 'agent')], [0, ['full', 'trusted-project']], label + ': after a session of 0.15.4 that station\'s chosen fence stays too');

  // ---- 5. a second copy that cannot be parsed still counts, and is written again ----
  const torn = folder();
  write0154(torn, key, crew());
  const t1 = boot(torn, key);
  pick(t1, 'forge', 'trusted-project');
  session0154(torn, key);
  fs.writeFileSync(path.join(torn, SECOND), '{"version":1,');
  const quiet = console.error; console.error = () => {};   // persist names the bad bytes it moves aside
  let t2; try { t2 = boot(torn, key); } finally { console.error = quiet; }
  A.eq([t2.moved().length, disk(torn, 'forge')], [0, ['full', 'trusted-project']], label + ': a torn second copy still says done: FORGE stays fenced');
  t2.save(++clock + 86400000 * 4);
  A.eq([second(torn), stored(torn).reachRestored], [{ version: 1, reachRestored: 1 }, 1], label + ': and the next roster save writes both records whole again');

  // ---- 6. neither record: the roster reads as never restored, and is restored once ----
  const backup = folder();
  fs.copyFileSync(path.join(ws, ROSTER), path.join(backup, ROSTER));   // the roster 0.15.4 last saved, without its folder's second copy
  if (key) fs.copyFileSync(path.join(ws, S.MARKER_NAME), path.join(backup, S.MARKER_NAME));
  A.eq([stored(backup).reachRestored, second(backup), disk(backup, 'forge')], [undefined, undefined, ['full', 'trusted-project']], label + ': a 0.15.4 roster put in a new folder carries neither record');
  const b1 = boot(backup, key);
  A.eq([b1.moved().length, disk(backup, 'forge'), stored(backup).reachRestored, second(backup)], [1, ['full', 'this-computer'], 1, { version: 1, reachRestored: 1 }],
    label + ': it is restored, once, and both records are written');
  A.eq(boot(backup, key).moved().length, 0, label + ': and never again');
}

// ---- 7. the second copy is no station data, and rides a recovery bundle like any plain store ----
{
  const only = folder();
  fs.writeFileSync(path.join(only, SECOND), JSON.stringify({ version: 1, reachRestored: 1 }));
  fs.writeFileSync(path.join(only, SECOND + '.bak'), JSON.stringify({ version: 1, reachRestored: 1 }));
  const view = stationRecord.read({ fs, path, platform: process.platform, now: Date.now, workspaceRoot: only });
  A.eq([view.station(), view.holdsHardProof(), view.holdsStationData()], [false, false, false], 'a folder holding only the second copy is no station to the station record: it can never trap a fresh install');
  const policy = stationRecovery._internals.classifyPolicy;
  A.eq([policy(SECOND).action, policy(SECOND + '.bak').action, policy(ROSTER).action], ['include', 'skip', 'include'], 'a recovery bundle carries the second copy with the roster it describes (and no .bak of either)');
}

// ---- 8. no key over a workspace the app sealed: the restore waits for the app's keyed boot ----
{
  const ws = folder();
  write0154(ws, KEY, crew());   // the desktop app on 0.15.4 sealed this roster
  A.ok(!!stored(ws).__seal && !!readJson(path.join(ws, S.MARKER_NAME)), 'setup: the workspace was sealed by the app');
  const before = bytes(ws, ROSTER);
  const bare = boot(ws, null);   // this build, with no key (a bare station or the terminal over the app's folder)
  A.eq([bare.mode, bare.seal.unkeyedOverSealed], ['unkeyed', true], 'a StarNet with no key over that workspace knows it cannot seal what it saves');
  A.eq([bare.moved().length, bare.roster.get('forge').executionProfile, bytes(ws, ROSTER) === before, second(ws), fs.existsSync(path.join(ws, ROSTER + S.LAST_SUFFIX))], [0, 'trusted-project', true, undefined, false],
    'it does not run the restore: FORGE stays on TRUSTED PROJECT as 0.15.4 left it, and nothing is written');
  A.eq(bare.restored(), false, 'and it does not count the restore as done');
  A.ok(bare.save(++clock + 86400000 * 5), 'an ordinary roster save by that StarNet succeeds');
  A.eq([!!stored(ws).__seal, stored(ws).reachRestored, second(ws), disk(ws, 'forge')], [false, undefined, undefined, ['full', 'trusted-project']], 'it is saved unsealed, with no record of a restore');
  const app = boot(ws, KEY);   // the app's next keyed boot
  A.eq(app.reconciled, [ROSTER], 'the app\'s next keyed boot reconciles that unsealed save (nothing in it added power)');
  A.eq([app.moved().length, disk(ws, 'forge'), !!stored(ws).__seal, stored(ws).reachRestored, second(ws)], [1, ['full', 'this-computer'], true, 1, { version: 1, reachRestored: 1 }],
    'and runs the restore itself, sealed: FORGE reaches THIS COMPUTER, with both records');
  const next = boot(ws, KEY);
  A.eq([next.moved().length, next.roster.get('forge').approvalMode, next.roster.get('forge').executionProfile], [0, 'full', 'this-computer'],
    'which holds at the boot after it: FORGE is Full Access on THIS COMPUTER, never dropped to Station Gear');
  // a bare station over a workspace nobody sealed is unchanged: it restores at once, as before
  const plain = folder();
  write0154(plain, null, crew());
  const p = boot(plain, null);
  A.eq([p.seal.unkeyedOverSealed, p.moved().length, disk(plain, 'forge')], [false, 1, ['full', 'this-computer']], 'a bare station over a workspace nobody sealed still restores at its first boot');
}

for (const d of temps) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (_) { /* best effort */ } }
A.report('reach-restore-rollback.test');
