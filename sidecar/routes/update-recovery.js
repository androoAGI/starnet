/* sidecar/routes/update-recovery.js — station update preparation + whole-station recovery bundle routes.
   Routes: POST /api/update/prepare, POST /api/update/cancel, GET /api/update/status,
           POST /api/recovery/backup, GET /api/recovery/info. */
'use strict';
const { json: _defaultRespondJson } = require('../respond.js');

const BROWSER_STORE_BODY_MAX = 96 << 20;

function makeUpdateRecoveryRoutes(deps) {
  const respondJson = (deps && deps.respondJson) || _defaultRespondJson;
  const { fs, path, os, platform, execPath, sidecarDir, workspaces, readBody, getUpdatePreparation, backupFile, stationRecovery } = deps;

  function browserStoreTooLarge(json, code) {
    return json(413, {
      ok: false, code, tooLarge: true, limitBytes: BROWSER_STORE_BODY_MAX,
      error: 'this window holds more than ' + (BROWSER_STORE_BODY_MAX >> 20) + ' MiB of station data, more than one request can carry. Nothing was written.'
    });
  }

  function recoveryInfo(file, flags) {
    const cli = path.resolve(sidecarDir, '..', 'bin', 'station-recovery.js');
    const exists = fs.existsSync(cli);
    const bundle = file ? String(file) : '<path to the bundle>';
    const cmd = args => exists ? stationRecovery.shellCommand(platform, [execPath, cli].concat(args)) : null;
    return {
      ok: true, workspace: workspaces, folder: backupFile.defaultExportDir(os.homedir()), node: execPath, cli: exists ? cli : null,
      shell: stationRecovery.shellName(platform), bundleKnown: !!file,
      commands: {
        inspect: cmd(['inspect', '--bundle', bundle]),
        rehearse: cmd(['rehearse', '--bundle', bundle]),
        restore: cmd(['restore', '--bundle', bundle, '--target', workspaces, '--replace-existing'].concat(Array.isArray(flags) ? flags : []))
      }
    };
  }

  async function handleUpdatePrepare(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    let body;
    try { body = JSON.parse(await readBody(req, BROWSER_STORE_BODY_MAX)) || {}; }
    catch (e) {
      if (res.headersSent) return;
      if (e && e.tooLarge) return browserStoreTooLarge(json, 'UPDATE_PREPARE_TOO_LARGE');
      return json(400, { ok: false, code: 'UPDATE_PREPARE_BAD_JSON', error: 'bad json' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { ok: false, code: 'UPDATE_PREPARE_BAD_BODY' });
    const browserStore = body.browserStore && typeof body.browserStore === 'object' && !Array.isArray(body.browserStore)
      ? body.browserStore : {};
    // waitForRuns: live runs start a DRAIN (202, answered at once) instead of refusing; GET /api/update/status follows it
    const result = await getUpdatePreparation().prepare({
      targetVersion: String(body.targetVersion || ''), force: body.force === true, waitForRuns: body.waitForRuns === true,
      pageFinalize: body.pageFinalize === true, finalize: body.finalize === true, drainId: body.drainId,
      browserStore: body.finalize === true ? body.browserStore : browserStore, timeoutMs: 8000
    });
    return json(result.ok ? (result.draining ? 202 : 200) : 409, result);
  }

  async function handleRecoveryBackup(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    let body;
    try { body = JSON.parse(await readBody(req, BROWSER_STORE_BODY_MAX)) || {}; }
    catch (e) {
      if (res.headersSent) return;
      if (e && e.tooLarge) return browserStoreTooLarge(json, 'BACKUP_TOO_LARGE');
      return json(400, { ok: false, code: 'BACKUP_BAD_JSON', error: 'this window could not send its state to the station' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { ok: false, code: 'BACKUP_BAD_BODY', error: 'bad request' });
    const browserStore = body.browserStore && typeof body.browserStore === 'object' && !Array.isArray(body.browserStore) ? body.browserStore : {};
    const result = await getUpdatePreparation().createBackup({ dir: backupFile.defaultExportDir(os.homedir()), browserStore, timeoutMs: 8000 });
    if (result.ok) result.recovery = recoveryInfo(result.file, result.gate && result.gate.flags);
    return json(result.ok ? 200 : 409, result);
  }

  function handleRecoveryInfo(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(recoveryInfo()));
  }

  async function handleUpdateCancel(req, res) {
    let body;
    try { body = JSON.parse((await readBody(req, 1024)) || '{}'); }
    catch (e) {
      if (!res.headersSent) respondJson(res, 400, { ok: false, code: 'UPDATE_CANCEL_BAD_BODY' });
      return;
    }
    // A previous window's delayed cancel must not thaw a newer preparation.
    const result = getUpdatePreparation().cancel(body?.drainId);
    return respondJson(res, result.ok ? 200 : 409, result);
  }

  function handleUpdateStatus(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(Object.assign({ ok: true }, getUpdatePreparation().status())));
  }

  return {
    recoveryInfo,
    routes: [
      { m: 'POST', exact: '/api/update/prepare', h: handleUpdatePrepare },
      { m: 'POST', exact: '/api/update/cancel', h: handleUpdateCancel },
      { m: 'GET', exact: '/api/update/status', h: handleUpdateStatus },
      { m: 'POST', exact: '/api/recovery/backup', h: handleRecoveryBackup },
      { m: 'GET', exact: '/api/recovery/info', h: handleRecoveryInfo }
    ]
  };
}

module.exports = { makeUpdateRecoveryRoutes, BROWSER_STORE_BODY_MAX };
