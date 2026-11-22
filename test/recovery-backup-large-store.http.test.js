/* node test/recovery-backup-large-store.http.test.js — a large station can make its RECOVERY BUNDLE (support report
   2026-11-22: "request body too large").

   The page sends its whole store in one body: the open agent's save as a JSON string inside JSON, plus every other
   station key. A save may itself be up to 16 MiB (the save route's cap) and its quotes are escaped again on the way, so
   the old 16 MiB cap on this route refused exactly the stations that most need a bundle. On the real sidecar:
   A. a ~20 MiB store backs up, and the bundle carries the big save byte for byte;
   B. a store past the new ceiling gets a 413 that says what happened in words, with its own code, and nothing is written;
   C. the pre-update route takes the same ceiling and answers the same way. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

function quiet(extra) {
  return Object.assign({ SKYNET_DEV: '1', SKYNET_CRON_ENABLED: '0', SKYNET_LOOP_ENABLED: '0', SKYNET_EDGE_TTS: '0',
    OPENROUTER_API_KEY: '', SKYNET_OPENROUTER_KEY: '', STARNET_OPENROUTER_KEY: '' }, extra || {});
}
// a save shaped like a busy one: thousands of sessions whose text is full of quotes, so the re-escaping inflates it
function bigSave(targetBytes) {
  const sessions = [];
  let size = 0, i = 0;
  while (size < targetBytes) {
    const s = { id: 'routine-' + i, title: 'run "' + i + '"', log: [{ role: 'assistant', text: 'said "done" \\ "ok" ' + 'x'.repeat(900) }] };
    sessions.push(s); size += JSON.stringify(s).length; i++;
  }
  return JSON.stringify({ schema: 'starnet.save', version: 1, agent: { id: 'agent', name: 'NOVA' }, sessions });
}

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-bigbackup-home-'));
  const downloads = path.join(home, 'Downloads');
  fs.mkdirSync(downloads);
  const stationHome = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-bigbackup-station-'));
  const app = SidecarFixture.create({ prefix: 'starnet-bigbackup-', env: quiet({ STARNET_CONNECTOR_ENCRYPTION_KEY: 'ab'.repeat(32), USERPROFILE: home, HOME: home }), timeoutMs: 30000 });
  fs.rmSync(app.workspace, { recursive: true, force: true });
  app.workspace = path.join(stationHome, 'workspaces');   // update-snapshots (a sibling) stays inside this test's folder
  fs.mkdirSync(app.workspace);
  try {
    const ws = app.workspace;
    fs.writeFileSync(path.join(ws, 'agent.save.json'), JSON.stringify({ version: 1, agentId: 'agent', updatedAt: 1000, savedAt: 1000, doc: { schema: 'starnet.save', version: 1, updatedAt: 1000, agent: { id: 'agent', name: 'NOVA' } } }));
    await app.start();

    // A. a store well past the old 16 MiB cap
    const save = bigSave(17 << 20);
    const store = { 'starnet.save': save, 'starnet.station.v1': '{"room":"lab"}' };
    const wire = Buffer.byteLength(JSON.stringify({ browserStore: store }));
    A.ok(wire > (16 << 20), 'the body is past the old 16 MiB cap (' + (wire >> 20) + ' MiB)');
    const made = await app.json('POST', '/api/recovery/backup', { browserStore: store });
    A.eq(made.status, 200, 'the large store backs up: ' + String(made.text).slice(0, 300));
    A.eq(made.body.ok, true, 'and the receipt says so');
    A.ok(made.body.file && fs.existsSync(made.body.file), 'the bundle is on disk');
    A.eq(path.dirname(made.body.file), downloads, 'in Downloads');
    // restored through the shipped CLI into an isolated folder: the browser store comes back byte for byte
    const isolated = fs.mkdtempSync(path.join(stationHome, 'isolated-'));
    const cli = path.join(__dirname, '..', 'bin', 'station-recovery.js');
    const restored = require('child_process').spawnSync(process.execPath, [cli, 'restore', '--bundle', made.body.file, '--target', path.join(isolated, 'workspaces')], { encoding: 'utf8', maxBuffer: 64 << 20 });
    A.eq(restored.status, 0, 'the bundle restores: ' + String(restored.stderr).slice(0, 300));
    const back = JSON.parse(fs.readFileSync(path.join(isolated, 'starnet-browser-restore.json'), 'utf8'));
    A.ok(back.store['starnet.save'] === save, 'the big save comes back byte for byte (' + (save.length >> 20) + ' MiB)');
    A.eq(back.store['starnet.station.v1'], '{"room":"lab"}', 'with the other station keys');
    const status = await app.json('GET', '/api/update/status');
    A.eq(status.body.frozen, false, 'the barrier came down');
    fs.unlinkSync(made.body.file);

    // B. past the ceiling: a 413 in words, nothing written
    const before = fs.readdirSync(downloads).length;
    const huge = { browserStore: { 'starnet.save': 'y'.repeat((96 << 20) + 1024) } };
    const refused = await app.json('POST', '/api/recovery/backup', huge);
    A.eq(refused.status, 413, 'a store past the ceiling is refused');
    A.eq(refused.body.code, 'BACKUP_TOO_LARGE', 'with its own code');
    A.eq(refused.body.tooLarge, true, 'flagged too large');
    A.ok(/MiB of station data/.test(refused.body.error) && /Nothing was written/.test(refused.body.error), 'and a sentence a person can read: ' + refused.body.error);
    A.eq(fs.readdirSync(downloads).length, before, 'no file was left behind');

    // C. the pre-update route shares the ceiling and the wording
    const prep = await app.json('POST', '/api/update/prepare', Object.assign({ targetVersion: '9.9.9' }, huge));
    A.eq(prep.status, 413, 'the pre-update route refuses the same body');
    A.eq(prep.body.code, 'UPDATE_PREPARE_TOO_LARGE', 'with its own code');
    A.eq((await app.json('GET', '/api/update/status')).body.frozen, false, 'and never raised a barrier');
  } finally {
    await app.dispose();
    const snapshots = path.join(stationHome, 'update-snapshots');
    for (const name of fs.existsSync(snapshots) ? fs.readdirSync(snapshots) : []) { try { fs.chmodSync(path.join(snapshots, name), 0o666); } catch (_) {} }
    fs.rmSync(stationHome, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
  A.report('recovery-backup-large-store.http.test');
})().catch(e => { console.error(e); process.exit(1); });
