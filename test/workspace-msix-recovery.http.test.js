/* node test/workspace-msix-recovery.http.test.js — the real host lists an MSIX-virtualized 0.13.x station for the
   Commander's pick, recovers it across a restart by COPY, and lists it no longer once a station lives here
   (fix plan 0.15.5 §1.5). Every OS data dir is a scratch sandbox: LOCALAPPDATA\Packages is the sandbox's, never the real one. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const INDEX = path.resolve(__dirname, '..', 'sidecar', 'index.js');
const TOKEN = 'workspace-msix-recovery-http-token-32b';

function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(e => e ? reject(e) : resolve(p)); });
  });
}
const diesFirst = (proc, output) => new Promise((_, reject) => proc.once('close', code => reject(new Error('sidecar exited before it was up (' + code + '):\n' + output()))));
function waitFor(fn, ms) {
  return new Promise((resolve, reject) => {
    const start = Date.now(); const tick = () => {
      if (fn()) return resolve();
      if (Date.now() - start > ms) return reject(new Error('sidecar boot timeout'));
      setTimeout(tick, 25);
    }; tick();
  });
}
function waitExit(child, ms) {
  return new Promise((resolve, reject) => {
    if (child.exitCode != null || child.signalCode != null) return resolve({ code: child.exitCode, signal: child.signalCode });
    const timer = setTimeout(() => reject(new Error('sidecar restart timeout')), ms);
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
}
function treeHash(root) {
  const rows = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else rows.push(path.relative(root, p) + ':' + crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
    }
  })(root);
  return rows.sort().join('\n');
}

(async () => {
  if (process.platform !== 'win32') { console.log('workspace-msix-recovery.http.test: SKIP (MSIX virtualization is Windows-only)'); A.report('workspace-msix-recovery.http.test'); return; }
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-msix-http-'));
  const local = path.join(sandbox, 'Local'), roaming = path.join(sandbox, 'Roaming');
  const current = path.join(roaming, 'ai.skynet.harness', 'workspaces');
  const msix = path.join(local, 'Packages', 'StarNet.Harness_8wekyb3d8bbwe', 'LocalCache', 'Roaming', 'ai.skynet.harness', 'workspaces');
  fs.mkdirSync(current, { recursive: true }); fs.mkdirSync(path.join(msix, 'agent'), { recursive: true });
  fs.writeFileSync(path.join(current, '.migration-receipt.json'), JSON.stringify({ version: 1, validated: true, files: [] }));
  fs.writeFileSync(path.join(msix, 'agent.save.json'), JSON.stringify({ version: 1, agentId: 'agent', updatedAt: 4242, savedAt: 4242,
    doc: { schema: 'starnet.save', version: 5, updatedAt: 4242, agent: { id: 'agent', name: 'VEGA' }, station: { rooms: [{ id: 'private-vega-marker' }], props: [] },
      workstreams: [{ id: 'general', history: [{ role: 'user', content: 'private-vega-marker' }] }] } }));
  fs.writeFileSync(path.join(msix, 'agent.roster.json'), JSON.stringify({ version: 1, agents: [{ agentId: 'agent', name: 'VEGA' }, { agentId: 'a2', name: 'ORI' }] }));
  fs.writeFileSync(path.join(msix, 'agent', 'notes.md'), 'package copy stays byte-exact');
  const msixBefore = treeHash(msix);
  const baseEnv = Object.assign({}, process.env, {
    LOCALAPPDATA: local, APPDATA: roaming, XDG_DATA_HOME: path.join(sandbox, 'xdg'),
    HOME: sandbox, USERPROFILE: sandbox, HOMEDRIVE: path.parse(sandbox).root.replace(/[\\\/]$/, ''), HOMEPATH: sandbox.slice(path.parse(sandbox).root.length - 1),
    SKYNET_WORKSPACES: current, SKYNET_API_TOKEN: TOKEN,
    SKYNET_LIVE_PRICES: '0', SKYNET_QUEST_REFRESH: '0', SKYNET_CRON: '0',
    SKYNET_OPENROUTER_KEY: '', STARNET_OPENROUTER_KEY: ''
  });
  delete baseEnv.ANTHROPIC_BASE_URL;
  let child = null;
  async function launch() {
    const port = await freePort(); let output = '';
    child = spawn(process.execPath, [INDEX], { env: Object.assign({}, baseEnv, { SKYNET_PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
    await Promise.race([waitFor(() => output.includes('http://127.0.0.1:' + port), 30000).catch(e => { throw new Error(e.message + ':\n' + output); }), diesFirst(child, () => output)]);
    return { child, port, output: () => output };
  }
  const get = async (port, route) => (await fetch('http://127.0.0.1:' + port + route, { headers: { 'X-StarNet-Token': TOKEN } }));
  try {
    const first = await launch();
    const res = await get(first.port, '/api/save?agent=agent');
    const raw = await res.text();
    const body = JSON.parse(raw);
    A.eq(body.save, null, 'fixture: the native workspace is empty');
    A.eq(body.lineage && body.lineage.priorInstallEvidence, true, 'the MSIX station holds the gate: no onboarding over it');
    A.eq((body.lineage.evidence || []).map(r => r.kind), ['msix-workspace'], 'the evidence names its MSIX source');
    const rows = body.lineage.recovery.candidates || [];
    const vega = rows.find(row => row.stationName === 'VEGA') || {};
    A.eq([rows.length, vega.recoverable, vega.explicitOnly, vega.crewCount, vega.stationId, vega.updatedAt], [1, true, true, 2, 'agent', 4242],
      'the Recovery list carries the MSIX station with its preview (crew, id, last saved), marked explicit-only');
    A.eq(body.lineage.recovery.automaticCandidateId, null, 'it is never the automatic candidate');
    A.ok(raw.indexOf(sandbox) < 0 && raw.indexOf(sandbox.replace(/\\/g, '\\\\')) < 0 && raw.indexOf('private-vega-marker') < 0, 'the page sees neither an absolute path nor save contents');
    A.eq(fs.existsSync(path.join(current, 'agent.save.json')), false, 'nothing was imported on its own');
    const reportRaw = await (await get(first.port, '/api/lineage/report')).text();
    A.ok(reportRaw.indexOf(sandbox.replace(/\\/g, '\\\\')) < 0 && reportRaw.indexOf('private-vega-marker') < 0, 'the recovery report is redacted too');

    const recover = await fetch('http://127.0.0.1:' + first.port + '/api/lineage/recover', {
      method: 'POST', headers: { 'X-StarNet-Token': TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ candidateId: vega.id })
    });
    A.eq(recover.status, 202, 'the Commander\'s pick is accepted for restart-time recovery');
    A.eq((await waitExit(first.child, 8000)).code, 75, 'the sidecar leaves with the guardian restart code');

    const second = await launch();
    const after = await (await get(second.port, '/api/save?agent=agent')).json();
    A.eq(after.save && after.save.agent && after.save.agent.name, 'VEGA', 'the next boot opens the recovered MSIX station');
    A.eq(after.save && after.save.station && after.save.station.rooms[0].id, 'private-vega-marker', 'its data came across whole');
    A.eq(fs.readFileSync(path.join(current, 'agent', 'notes.md'), 'utf8'), 'package copy stays byte-exact', 'the whole generation was copied');
    A.eq(treeHash(msix), msixBefore, 'the MSIX original is byte-for-byte unchanged');
    // leftover MSIX copy + a valid station: nothing new to see
    A.eq((after.lineage.evidence || []).some(r => r.kind === 'msix-workspace'), false, 'with a station here, the leftover package copy is no evidence');
    A.eq((after.lineage.recovery.candidates || []).length, 0, 'and no Recovery row');
    A.report('workspace-msix-recovery.http.test');
  } finally {
    if (child) {
      try { child.kill('SIGKILL'); } catch (_) {}
      await new Promise(resolve => { if (child.exitCode != null || child.signalCode != null) resolve(); else child.once('exit', resolve); });
    }
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
