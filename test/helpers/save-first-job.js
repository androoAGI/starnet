/* test/helpers/save-first-job.js — one job of one agent as runOnceCore builds it: real Git, the real restore-point store, the real file, voice and
   command tools, and the station's own checkpointMutation, lifted out of sidecar/index.js. A fake clock moves on with skip(ms). */
'use strict';
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const { makeCheckpointStore } = require('../../sidecar/checkpoint-store.js');
const { runGit } = require('./checkpoint-rows.js');
const { makeFsTools } = require('../../sidecar/tools/builtin/fs.js');
const { makeVoiceTools } = require('../../sidecar/tools/builtin/voice.js');
const { makeShellTool } = require('../../sidecar/tools/builtin/shell.js');
const { readSidecarIndex } = require('./source.js');
const saveFirst = require('../../sidecar/save-first.js');
const index = readSidecarIndex();
const lifted = /checkpointMutation: (require\('\.\/save-first\.js'\)\.oneAtATime\([\s\S]+?\n    \}, \{ now: \(\) => performance\.now\(\) \}\)),/.exec(index);
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-save-restore-')));
let made = 0;

// one job of one agent, as runOnceCore builds it. git: what happens to each Git call; skip(ms) moves the job's clock on
function job(git, opts) {
  const root = path.join(BASE, 'w' + (++made)), home = path.join(root, 'hero'); fs.mkdirSync(home, { recursive: true });
  const o = opts || {}, events = [], disk = Object.assign({}, fsp, o.fsp); let ahead = 0, turn = 1, stamp = 1700000000000;
  const store = makeCheckpointStore({ fs, pathMod: path, root, runGit: (a, x) => git(a, x), clock: { now: () => (stamp += 5) }, keep: 50 });
  const performance = { now: () => Date.now() + ahead };
  const names = { require: () => saveFirst, CHECKPOINTS_ENABLED: o.off !== true, executionEnvironment: { forAgent: () => null }, agentId: 'hero', fsJail: { safeAgentId: a => a }, path, WORKSPACES: root,
    checkpointPathInside: (p, base) => p === base || p.startsWith(base + path.sep), checkpointPermanentRoot: () => null, execution: { checkpointTurn: () => turn, advanceCheckpoint: () => { turn++; } },
    mutationTries: saveFirst.makeTries({ now: performance.now }), checkpointStore: store, emit: (n, p) => events.push([n, p]), runId: 'r1', failNote: () => {}, performance };
  const checkpointMutation = new Function(...Object.keys(names), 'return ' + lifted[1])(...Object.values(names));
  const ctx = { agentId: 'hero', surface: 'interactive', emit: (n, p) => events.push([n, p]), checkpointMutation, signal: o.signal };
  const f = makeFsTools({ fsp: disk, pathMod: path, root }), voice = makeVoiceTools({ fsp: disk, pathMod: path, root, synth: async () => ({ ok: true, buf: Buffer.from('new take'), ext: 'mp3' }) }).generateTool;
  const shell = makeShellTool({ spawn: require('node:child_process').spawn, fs, pathMod: path, root }).execTool;
  return { store, events, checkpointMutation, home, skip: ms => { ahead += ms; }, put: (n, b) => { fs.mkdirSync(path.dirname(path.join(home, n)), { recursive: true }); fs.writeFileSync(path.join(home, n), b); }, get: n => fs.readFileSync(path.join(home, n), 'utf8'), has: n => fs.existsSync(path.join(home, n)),
    write: (p, content) => f.writeTool.run({ path: p, content }, ctx), append: (p, content) => f.appendTool.run({ path: p, content }, ctx), read: p => f.readTool.run({ path: p }, ctx), patch: text => f.patchTool.run({ patch: '*** Begin Patch\n' + text + '\n*** End Patch' }, ctx), edit: (p, find, replace) => f.editTool.run({ path: p, find, replace }, ctx),
    speak: p => voice.run({ text: 'hello', path: p }, ctx), sh: cmd => shell.run({ cmd }, ctx), points: () => store.list('hero').snapshots,
    kept: () => { const d = path.join(home, 'kept-originals'); return fs.existsSync(d) ? fs.readdirSync(d).map(n => fs.readFileSync(path.join(d, n), 'utf8')).sort() : []; } };
}
const fails = async p => { try { await p; return ''; } catch (e) { return e.message; } };

module.exports = { job, lifted, BASE, fails, runGit, fs, path };
