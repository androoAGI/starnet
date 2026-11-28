/* test/upgrade/rig.js — the machinery of the UPGRADE GATE (scripts/upgrade-gate.mjs, `npm run test:upgrade`).
   Not a test: nothing here runs on require.

   WHAT THE GATE DOES. It boots the sidecar of a RELEASED tag (the code users run today, taken with `git archive`), lets
   that release itself write the state a real station holds, then boots the CANDIDATE on the very same folders and asks
   the same questions of both. A thing that worked on the release and does not work on the candidate is a broken
   update. This file is the plumbing for that:

     extractTree(repo, ref, into)   the sidecar, shared/, the page modules the sidecar loads and the release's own test
                                    helpers, as that ref committed them -> the folder (reused when already there)
     makeSandbox(label)             one scratch root holding the workspace, the app-data profile, a home folder and an
                                    "outside" folder (a place outside the workspace). .snapshot() / .restore() copy the
                                    whole root away and put it back at the SAME path, so both releases start from
                                    byte-identical state at identical absolute paths.
     boot(tree, sb, port, env)      that tree's sidecar/index.js as the desktop app runs it (keyed seal, the shell's IPC
                                    key, the window's own key) on the sandbox, every per-user root pointed into it.
                                    -> st { B, API, IPC, call, viaDesk, stop, out }
     probeModel(names)              a scripted OpenAI-compatible model. A run's user text names a plan, PROBE[KEY]; the
                                    model makes that plan's tool calls in order, then answers "done KEY".
     watchedRun / runNow / told / made / resultOf   one watched run, one unattended fire, and what came of a call.

   ISOLATION. A station booted without its per-user roots overridden finds the developer's REAL station (the boot-time
   recovery scan reads %APPDATA%, %LOCALAPPDATA% and the home folder). Every boot here gets an allowlisted environment
   and all of those roots inside the sandbox, USERPROFILE and HOME included. */
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { allocatePort } = require('../helpers/ports.js');

const HOST = '127.0.0.1';
const API = 'upgrade-gate-api-token-' + 'a'.repeat(40), IPC = 'upgrade-gate-ipc-token-' + 'b'.repeat(40);
const KEYHEX = 'c'.repeat(64);
const FAKE_KEY = 'sk-or-v1-upgrade-gate-fake';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* What a release needs to boot and to found a station the way it defines one: its sidecar, the shared contract, its page,
   its version, and the two helpers by which that release's own tests write "a founded station" (test/helpers/station.js
   and the floor it saves). Only those two helpers: the rest of a tag's test/helpers holds fixture keys, and a release
   tree is code to run, not evidence.

   WHERE A TREE LIVES: under the OS temp folder, never in the repository (.dogfood is shareable evidence and is linted as
   such). node_modules is not in a tag, so each tree gets a junction to the repository's install, and node resolves the
   release's packages from it. */
const TREE_PATHS = ['sidecar', 'shared', 'frontend', 'package.json', 'test/helpers/station.js', 'test/helpers/saved-floor.js', 'test/fixtures/station-record-cases.json'];
const TREES_ROOT = path.join(os.tmpdir(), 'starnet-upgrade-trees');
/* THE ART IS NOT EXTRACTED. frontend/assets is 1.3 GB of sprites in every tag; a release tree gets the page's code as the
   tag committed it and a junction to the working tree's art. A sprite the release had and the candidate dropped is a 404
   on the old page; what this gate judges is stored state and behaviour, not pixels. */
const ART = 'frontend/assets';
const TREE_FORMAT = 3;   // bump to re-extract cached trees when what a tree holds changes

function git(repo, args, opts) {
  const r = spawnSync('git', args, Object.assign({ cwd: repo, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 }, opts || {}));
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' failed: ' + String(r.stderr || r.error || '').trim().split(/\r?\n/)[0]);
  return r.stdout;
}

/* IS THE WORKING TREE THE COMMIT? (the second 0.15.5 audit, 2026-11-28). The gate boots the working tree, and a green run
   writes a receipt that names HEAD, so the tree it tested must BE that commit. The check used to look only under sidecar/,
   shared/, frontend/app and package.json, while the station it boots serves its page from all of frontend/ (index.html, the
   stylesheets, frontend/js) and is founded by test/helpers: a receipt could name a commit whose page is not the one tested.
   -> one `git status --porcelain` line ('XY path') for
        - every TRACKED path that differs from HEAD, staged or not (modified, added to the index, deleted, renamed),
          wherever in the repository it is;
        - as before, a file git does not track yet under codePaths, the code the gate runs: a new module or scenario
          file there runs without being in the commit. Untracked files anywhere else, and ignored files, never count.
      [] = the tree is the commit. */
function notTheCommit(repo, codePaths) {
  const linesOf = out => out.split(/\r?\n/).filter(Boolean);
  const tracked = linesOf(git(repo, ['status', '--porcelain', '--untracked-files=no']));
  const fresh = codePaths && codePaths.length ? linesOf(git(repo, ['status', '--porcelain', '--untracked-files=all', '--'].concat(codePaths))).filter(l => l.startsWith('??')) : [];
  return tracked.concat(fresh);
}

function extractTree(repo, ref, intoRoot) {
  const sha = git(repo, ['rev-parse', '--verify', ref + '^{commit}']).trim();
  const dir = path.join(intoRoot || TREES_ROOT, sha.slice(0, 12));
  const stamp = path.join(dir, '.extracted');
  const artLink = path.join(dir, ART), modLink = path.join(dir, 'node_modules');
  // a cached tree is reused only when it is whole AND its two junctions lead into THIS checkout (the cache is shared by every worktree)
  const leadsTo = (link, target) => { try { return fs.realpathSync(link).toLowerCase() === fs.realpathSync(target).toLowerCase(); } catch (_) { return false; } };
  try {
    const stamped = JSON.parse(fs.readFileSync(stamp, 'utf8')).format === TREE_FORMAT;
    const whole = fs.existsSync(path.join(dir, 'sidecar', 'index.js'));   // its presence only: the release's sidecar is spawned, never read as text
    if (stamped && whole) {
      for (const [link, target] of [[artLink, path.join(repo, ART)], [modLink, path.join(repo, 'node_modules')]]) {
        if (leadsTo(link, target)) continue;
        try { if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link); } catch (_) { /* no link */ }
        if (fs.existsSync(target)) fs.symlinkSync(target, link, 'junction');
      }
      return { dir, sha, ref };
    }
  } catch (_) { /* not extracted yet, or an older shape */ }
  for (const link of [artLink, modLink]) { try { if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link); } catch (_) { /* no link */ } }   // never recurse through a junction
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const present = TREE_PATHS.filter(p => spawnSync('git', ['cat-file', '-e', sha + ':' + p], { cwd: repo, windowsHide: true }).status === 0);
  for (const need of ['sidecar', 'shared', 'frontend', 'package.json']) if (!present.includes(need)) throw new Error(ref + ' has no ' + need + ': not a StarNet release tree');
  const tar = path.join(dir, '.tree.tar');
  git(repo, ['archive', '--format=tar', '-o', tar, sha].concat(present, [':(exclude)' + ART]), { encoding: 'buffer' });
  const x = spawnSync('tar', ['-xf', path.basename(tar)], { cwd: dir, encoding: 'utf8', windowsHide: true });
  if (x.status !== 0) throw new Error('could not unpack ' + ref + ': ' + String(x.stderr || x.error || '').trim().split(/\r?\n/)[0]);
  fs.rmSync(tar, { force: true });
  const art = path.join(repo, ART), mods = path.join(repo, 'node_modules');
  if (fs.existsSync(art) && !fs.existsSync(artLink)) fs.symlinkSync(art, artLink, 'junction');
  if (!fs.existsSync(mods)) throw new Error('this checkout has no node_modules: run npm install (a worktree links the integration tree\'s)');
  fs.symlinkSync(mods, modLink, 'junction');
  fs.writeFileSync(stamp, JSON.stringify({ ref, sha, format: TREE_FORMAT, at: new Date().toISOString() }) + '\n');
  return { dir, sha, ref };
}

function versionOf(treeDir) {
  try { return String(JSON.parse(fs.readFileSync(path.join(treeDir, 'package.json'), 'utf8')).version || ''); } catch (_) { return ''; }
}

function makeSandbox(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-upgrade-' + String(label).replace(/[^a-z0-9-]/gi, '-') + '-'));
  const snap = root + '.snap';
  const sb = { root, ws: path.join(root, 'workspaces'), profile: path.join(root, 'appdata'), home: path.join(root, 'home'), outside: path.join(root, 'outside') };
  for (const d of [sb.ws, sb.profile, sb.home, sb.outside]) fs.mkdirSync(d, { recursive: true });
  const rm = p => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch (_) { /* reported by the caller's next step */ } };
  sb.snapshot = () => { rm(snap); fs.cpSync(root, snap, { recursive: true }); };
  sb.restore = () => {
    if (!fs.existsSync(snap)) throw new Error('no snapshot to restore for ' + root);
    rm(root);
    if (fs.existsSync(root) && fs.readdirSync(root).length) throw new Error('could not clear ' + root + ' before the restore (a process still holds a file in it)');
    fs.cpSync(snap, root, { recursive: true });
  };
  sb.cleanup = () => { rm(root); rm(snap); };
  return sb;
}

// the variables a booted station may inherit; everything else in the parent environment is dropped (provider keys, STARNET_/SKYNET_ overrides)
const PASS_ENV = new Set(['PATH', 'PATHEXT', 'COMSPEC', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'TEMP', 'TMP', 'TMPDIR', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'OS',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'PROGRAMDATA', 'ALLUSERSPROFILE', 'PUBLIC',
  'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TZ']);

/* mode 'desktop' (the default): the station as the desktop app runs it (the shell's IPC key, the window's own key, a keyed
   seal). mode 'bare': the station a browser tab owns (no shell): the page it serves holds the owner's key, which is what a
   scenario driving the real page in a browser needs. */
function stationEnv(sb, port, extra, mode) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (v != null && PASS_ENV.has(k.toUpperCase())) env[k] = String(v);
  return Object.assign(env, {
    APPDATA: sb.profile, LOCALAPPDATA: sb.profile, XDG_DATA_HOME: sb.profile, XDG_CONFIG_HOME: sb.profile, USERPROFILE: sb.home, HOME: sb.home,
    SKYNET_PORT: String(port), STARNET_PORT: String(port), SKYNET_WORKSPACES: sb.ws, STARNET_WORKSPACES: sb.ws,
    SKYNET_EDGE_TTS_PROBE: '0', STARNET_CLAUDE_BIN: path.join(sb.profile, 'no-claude-cli.cmd'), SKYNET_AUX_BUDGET: '0',
    SKYNET_FULL_ACCESS: '', STARNET_FULL_ACCESS: '', STARNET_DEV: '', SKYNET_DEV: '',
    SKYNET_API_TOKEN: API, STARNET_API_TOKEN: API, STARNET_DESK_CODE_TO_LOG: '1'
  }, mode === 'bare' ? {} : { SKYNET_DESKTOP_SHELL: '1', STARNET_DESKTOP_SHELL: '1', SKYNET_IPC_TOKEN: IPC, STARNET_IPC_TOKEN: IPC, STARNET_CONNECTOR_ENCRYPTION_KEY: KEYHEX }, extra || {});
}

function boot(treeDir, sb, port, extraEnv, opts) {
  const entry = path.join(treeDir, 'sidecar', 'index.js');
  if (!fs.existsSync(entry)) return Promise.reject(new Error('no sidecar/index.js under ' + treeDir));
  const timeoutMs = (opts && opts.timeoutMs) || 150000;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--require', path.join(__dirname, 'net-guard.js'), entry], { cwd: treeDir, env: stationEnv(sb, port, extraEnv, opts && opts.mode), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buf = '', done = false;
    const listening = new RegExp('Open in your browser:\\s+http://127\\.0\\.0\\.1:' + port + '(?!\\d)');
    const finish = (err, val) => { if (done) return; done = true; clearTimeout(timer); err ? reject(err) : resolve(val); };
    const on = d => { buf += d.toString(); if (buf.length > 4e6) buf = buf.slice(-2e6); if (!done && listening.test(buf)) finish(null, station(child, port, () => buf)); };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('error', e => finish(new Error('could not start ' + entry + ': ' + e.message)));
    child.on('close', c => { child.exited = true; finish(new Error('the station exited (' + c + ') before it listened\n' + buf.slice(-3000))); });
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { /* gone */ } finish(new Error('the station did not listen within ' + timeoutMs + ' ms\n' + buf.slice(-3000))); }, timeoutMs);
  });
}

function station(child, port, out) {
  const B = 'http://' + HOST + ':' + port;
  const call = async (tok, method, p, body, extra) => {
    const r = await fetch(B + p, { method, headers: Object.assign({ 'Content-Type': 'application/json', 'X-StarNet-Token': tok, Origin: B }, extra || {}), body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let v; try { v = JSON.parse(t); } catch (_) { v = t; }
    return { status: r.status, body: v };
  };
  /* The owner's request, answered at the desk when the release asks at the desk. A release from before the desk
     question (0.15.0) simply answers the first request; a later one returns its challenge, the shell says yes with
     the challenge's own words, and the request is sent again with the proof. */
  const viaDesk = async (method, p, body) => {
    const first = await call(API, method, p, body);
    const ch = first.body && first.body.deskConfirm;
    if (first.status !== 403 || !ch) return first;
    const ok = await call(IPC, 'POST', '/api/desk/approve', { id: ch.id, title: ch.title, summary: ch.summary, verb: ch.verb });
    if (ok.status !== 200) return { status: ok.status, body: ok.body, deskRefused: true };
    return call(API, method, p, body, { 'X-StarNet-Desk-Proof': ch.id });
  };
  const stop = async () => {
    await sleep(400);   // let a debounced store write land, as a person closing the app a moment after their last click would
    if (!child.exited) { try { child.kill(); } catch (_) { /* gone */ } }
    for (let i = 0; i < 100 && !child.exited; i++) await sleep(100);
    if (!child.exited) { try { child.kill('SIGKILL'); } catch (_) { /* gone */ } }
    await sleep(300);
  };
  // a crash: no pause for writes to land (what a power cut or a killed process leaves behind)
  const crash = async () => {
    if (!child.exited) { try { child.kill('SIGKILL'); } catch (_) { /* gone */ } }
    for (let i = 0; i < 100 && !child.exited; i++) await sleep(100);
    await sleep(300);
  };
  return { child, B, port, API, IPC, call, viaDesk, stop, crash, out };
}

/* ───────────────────────────── the scripted model ───────────────────────────── */

const textOf = c => typeof c === 'string' ? c : JSON.stringify(c == null ? '' : c);

/* names: the model ids it answers to. plans: { KEY: { brief?: true, calls: [{ name, args }], hang?: true } }, read at
   request time (a scenario may add plans after the server is up). A plan with hang:true never answers: the request stays
   open, which is how a scenario leaves a run in flight for a crash.
   A plan is followed only on a WORK request (one offering a file tool or the terminal): after a run the station makes
   calls of its own that replay the run's prompt (a reflection, a skill worker), and a planned call made to one of those
   comes back "unknown tool" under the same call id. */
function probeModel(names, plans) {
  const seen = [], notOffered = [], open = new Set();
  const sse = (res, delta, fin) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: fin }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  };
  const decide = (b, at) => {
    const msgs = b.messages || [];
    let key = '';
    for (const m of msgs) if (m && m.role === 'user') { const re = /PROBE\[([A-Z0-9_]+)\]/g; let x; const t = textOf(m.content); while ((x = re.exec(t))) key = x[1]; }
    const plan = key && plans[key];
    if (!plan) return { text: 'nothing to do' };
    if (plan.hang) return { hang: true };
    const offered = new Set((Array.isArray(b.tools) ? b.tools : []).map(t => t && t.function && t.function.name).filter(Boolean));
    if (!['fs_read', 'fs_write', 'shell_exec'].some(n => offered.has(n))) return { text: 'noted' };
    const results = new Map();
    for (const m of msgs) if (m && m.role === 'tool') results.set(String(m.tool_call_id), textOf(m.content));
    const briefId = 'brief_' + key;
    const brief = { id: briefId, name: 'brief_proceed', args: { objective: 'do exactly what was asked', deliverable: 'the tool result', assumptions: ['none'] } };
    const canBrief = offered.has('brief_proceed');
    if (plan.brief && canBrief && !results.has(briefId)) return brief;
    const calls = plan.calls || [];
    for (let i = 0; i < calls.length; i++) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const id = 'p_' + key + '_' + i + '_' + attempt;
        if (!results.has(id)) {
          if (!offered.has(calls[i].name)) notOffered.push({ key, i, name: calls[i].name, at });
          return { id, name: calls[i].name, args: calls[i].args };
        }
        if (/Task Brief gate/.test(results.get(id))) { if (canBrief && !results.has(briefId)) return brief; continue; }
        break;
      }
    }
    return { text: 'done ' + key };
  };
  const srv = http.createServer((req, res) => {
    if (req.url.includes('/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [].concat(names).map(id => ({ id, context_length: 8000, supported_parameters: ['tools'], pricing: { prompt: '0.000001', completion: '0.000002' } })) })); }
    if (req.url.includes('/auth/key')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: { label: 'Upgrade Gate Local Wire' } })); }   // the first-run key check
    if (!req.url.includes('/chat/completions')) { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      let b = {}; try { b = JSON.parse(raw); } catch (_) { b = {}; }
      seen.push(b);
      const step = decide(b, seen.length - 1);
      if (step.hang) { open.add(res); res.on('close', () => open.delete(res)); return; }
      if (step.name) return sse(res, { tool_calls: [{ index: 0, id: step.id, type: 'function', function: { name: step.name, arguments: JSON.stringify(step.args || {}) } }] }, 'tool_calls');
      return sse(res, { content: step.text || 'done' }, 'stop');
    });
  });
  return new Promise(r => srv.listen(0, HOST, () => r({
    srv, seen, notOffered, plans, base: 'http://' + HOST + ':' + srv.address().port + '/v1',
    // a new phase starts with nothing seen: both releases are asked the same plans under the same call ids
    reset() { seen.length = 0; notOffered.length = 0; for (const res of open) { try { res.destroy(); } catch (_) { /* gone */ } } open.clear(); },
    hanging: () => open.size,
    close: () => new Promise(c => { for (const res of open) { try { res.destroy(); } catch (_) { /* gone */ } } srv.close(() => c()); if (srv.closeAllConnections) srv.closeAllConnections(); })
  })));
}

// the tool result text the model was handed for call id, or null when it never saw one
function told(model, id) {
  for (const b of model.seen) for (const m of (b.messages || [])) if (m && m.role === 'tool' && String(m.tool_call_id) === id) return textOf(m.content);
  return null;
}
// did the model make call id (an assistant turn carrying it came back in a later request)?
function made(model, id) {
  return model.seen.some(b => (b.messages || []).some(m => m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.some(tc => tc && String(tc.id) === id)));
}
// the work requests the model got for a plan key (the ones offering tools), in order
function requestsFor(model, key) {
  const re = new RegExp('PROBE\\[' + key + '\\]');
  return model.seen.filter(b => Array.isArray(b.tools) && b.tools.length && re.test(JSON.stringify(b.messages || [])));
}

const lines = body => String(textOf(body)).split('\n').map(s => s.trim()).filter(Boolean).map(s => { try { return JSON.parse(s); } catch (_) { return null; } }).filter(Boolean);
const resultOf = (events, id) => events.find(e => e && e.name === 'agent.tool_result' && e.payload && e.payload.callId === id) || null;

/* one watched run from the StarNet window (its own key). Every approval card is answered o.decision ('deny' unless said),
   so a card that should not exist shows up as a prompt AND as a failed call. */
async function watchedRun(st, o) {
  const H = { 'Content-Type': 'application/json', 'X-StarNet-Token': o.token || st.API, Origin: st.B };
  const res = await fetch(st.B + '/api/run', { method: 'POST', headers: H, body: JSON.stringify(Object.assign({
    key: FAKE_KEY, provider: 'openrouter', model: o.model || 'test/model', agentId: o.agentId,
    streamId: 'upgrade-' + o.key + '-' + Date.now(), isTask: true, placed: [],
    messages: [{ role: 'user', content: (o.text || 'Upgrade probe.') + ' PROBE[' + o.key + ']' }]
  }, o.body || {})) });
  const events = [], prompts = [];
  if (res.status !== 200) return { status: res.status, events, prompts, runId: '', error: await res.text() };
  let buf = '', runId = '';
  for await (const chunk of res.body) {
    buf += Buffer.from(chunk).toString();
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch (_) { continue; }
      events.push(ev);
      if (ev.name === 'agent.run.start' && !runId) runId = ev.payload.runId;
      if (ev.name === 'permission.prompt') {
        prompts.push(ev.payload);
        await fetch(st.B + '/api/consent', { method: 'POST', headers: H, body: JSON.stringify({ runId, promptId: ev.payload.promptId, decision: o.decision || 'deny' }) });
      }
    }
  }
  return { status: 200, events, prompts, runId };
}

// an unattended fire of a routine (Run Now). -> { status, events, raw }
async function runNow(st, id) {
  const r = await st.call(st.API, 'POST', '/api/cron/run', { id });
  return { status: r.status, events: lines(r.body), raw: r.body };
}

// how a fire ended, from its own events
function fireDigest(events) {
  const top = events.filter(e => e && e.payload && !e.payload.parentRunId);
  const start = (top.find(e => e.name === 'agent.run.start') || {}).payload || null;
  const end = (top.find(e => e.name === 'agent.run.end') || {}).payload || null;
  const errors = top.filter(e => e.name === 'agent.run.error').map(e => e.payload);
  return { start, end, errors };
}

function findFile(dir, name) {
  let list = [];
  try { list = fs.readdirSync(dir); } catch (_) { return null; }
  for (const n of list) {
    const f = path.join(dir, n);
    let s; try { s = fs.lstatSync(f); } catch (_) { continue; }
    if (s.isDirectory() && !s.isSymbolicLink()) { const x = findFile(f, name); if (x) return x; }
    else if (n === name) return f;
  }
  return null;
}

const cut = (s, n) => String(s == null ? '(nothing)' : s).replace(/\s+/g, ' ').slice(0, n || 220);
const modelEnv = llm => ({ SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: FAKE_KEY, STARNET_OPENROUTER_KEY: FAKE_KEY,
  SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', SKYNET_CONSENT_TIMEOUT_MS: '4000', STARNET_CONSENT_TIMEOUT_MS: '4000' });

module.exports = { HOST, API, IPC, KEYHEX, FAKE_KEY, TREE_PATHS, TREES_ROOT, sleep, git, notTheCommit, extractTree, versionOf, makeSandbox, stationEnv, boot, allocatePort,
  probeModel, told, made, requestsFor, lines, resultOf, watchedRun, runNow, fireDigest, findFile, cut, textOf, modelEnv };

/* ───────────────────────────── the page's own verdict on a save ───────────────────────────── */

/* What a tree's PAGE makes of a save document: its frontend/app/save.js, loaded as the page loads it, reading the document
   from its cache. -> { status: 'ok' | 'none' | 'future' | 'error', version, doc } ('future' = the page refuses the save;
   'none' = it would start a new game). */
function pageSaveVerdict(treeDir, doc) {
  const vm = require('vm');
  const map = new Map([['starnet.save', JSON.stringify(doc)]]);
  const storage = { get length() { return map.size; }, key: i => Array.from(map.keys())[i] || null, getItem: k => map.has(String(k)) ? map.get(String(k)) : null,
    setItem: (k, v) => { map.set(String(k), String(v)); }, removeItem: k => { map.delete(String(k)); } };
  const Workstreams = require(path.join(treeDir, 'frontend', 'app', 'workstreams.js'));
  const sandbox = { localStorage: storage, Workstreams, console: { warn() {}, log() {}, error() {} } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(treeDir, 'frontend', 'app', 'save.js'), 'utf8') + '\n;globalThis.__Save = Save;', sandbox, { filename: 'frontend/app/save.js' });
  const v = sandbox.__Save.loadStatus();
  return { status: v.status, version: v.version, doc: v.doc ? JSON.parse(JSON.stringify(v.doc)) : null };
}

const digest = v => require('crypto').createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/* ───────────────────────────── a real browser on the station's page ───────────────────────────── */

/* Headless Chrome on the page a station serves, with its profile INSIDE the sandbox: what the page keeps in the browser
   (localStorage) is snapshotted and restored with everything else, and the three boots of a scenario share one port, so
   the origin that state is bound to never changes. close() ends Chrome the polite way first, so its storage is flushed.
   -> { cdp, eval(expr), press(key), waitFor(expr, ms, each), goto(url), shot(file), exceptions, consoleErrors, close() } */
async function openBrowser(sb) {
  const { pathToFileURL } = require('url');
  const lib = await import(pathToFileURL(path.join(__dirname, '..', '..', 'scripts', 'lib', 'cdp.mjs')).href);
  const cdpPort = await allocatePort();
  const profileDir = path.join(sb.root, 'chrome-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  const { proc } = lib.launchChrome({ cdpPort, win: '1440,900', profileDir });
  proc.on('error', () => {});
  let exited = false; proc.on('exit', () => { exited = true; });
  let cdp;
  try { cdp = await lib.connectCDP(cdpPort); }
  catch (e) { try { proc.kill(); } catch (_) { /* gone */ } throw e; }
  const diag = lib.collectDiagnostics(cdp);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  const KEYS = { Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 } };
  const ev = expr => lib.evalJS(cdp, expr);
  return {
    cdp, eval: ev, exceptions: diag.exceptions, consoleErrors: diag.consoleMsgs,
    goto: url => cdp.send('Page.navigate', { url }),
    async press(name) { const k = KEYS[name]; await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, k)); await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, k)); },
    async waitFor(expr, ms, each) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(400)) { if (each) await each(); if (await ev(expr).catch(() => false)) return true; }
      return !!(await ev(expr).catch(() => false));
    },
    async shot(file) { try { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); } catch (_) { /* a shot is evidence, never a failure */ } },
    async close() {
      try {
        const v = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/version')).json();
        const ws = new WebSocket(v.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
        ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      } catch (_) { /* fall through to the kill */ }
      for (let i = 0; i < 60 && !exited; i++) await sleep(100);
      if (!exited) { try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }); } catch (_) { /* not Windows */ } try { proc.kill('SIGKILL'); } catch (_) { /* gone */ } }
      for (let i = 0; i < 30 && !exited; i++) await sleep(100);
      await sleep(500);   // the profile's files are released a moment after the last process ends
    }
  };
}

Object.assign(module.exports, { pageSaveVerdict, digest, openBrowser });
