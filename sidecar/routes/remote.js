/* sidecar/routes/remote.js — StarNet Remote devices, pairing, view mirror, and revocation routes. */
'use strict';

function makeRemoteRoutes(deps) {
  const {
    readBody, readBodyBuffer, respondJson, failNote, deskGate,
    remoteSnapshot, remoteHost, remoteView, remoteDevices, remoteSessions,
    getRemoteRelay, remoteLan, remoteLanUrls, REMOTE_RELAY_URL, REMOTE_LAN_ON,
    remoteStartDoors, remoteStopDoors, remoteCrypto, remoteVoice, remotePush
  } = deps;

  function handleRemoteStatus(req, res) { respondJson(res, 200, remoteSnapshot()); }

  function handleRemoteRecent(req, res) { respondJson(res, 200, { ok: true, runs: remoteHost.recentRuns() }); }

  function handleRemoteViewWant(req, res) {
    const m = remoteView.meta();
    respondJson(res, 200, { ok: true, enabled: remoteDevices.enabled(), want: remoteDevices.enabled() && remoteView.wanted(), at: m ? m.at : null });
  }

  async function handleRemoteViewPut(req, res) {
    if (!remoteDevices.enabled()) return respondJson(res, 409, { ok: false, error: 'Remote is off' });
    let b;
    try { b = JSON.parse((await readBodyBuffer(req, 3 * 1024 * 1024, res)).toString('utf8') || '{}'); }
    catch (_) { if (!res.headersSent) respondJson(res, 400, { ok: false, error: 'bad request' }); return; }
    if (b && b.same === true) { const ok = remoteView.touch(); return respondJson(res, ok ? 200 : 409, { ok }); }
    const r = remoteView.put(b);
    respondJson(res, r.ok ? 200 : 400, r);
  }

  async function handleRemoteViewCrew(req, res) {
    if (!remoteDevices.enabled()) return respondJson(res, 409, { ok: false, error: 'Remote is off' });
    let b; try { b = JSON.parse((await readBody(req, 256 * 1024, res)) || '{}') || {}; } catch (_) { if (!res.headersSent) respondJson(res, 400, { ok: false, error: 'bad request' }); return; }
    const r = remoteView.putCrew(b.bodies, b.paused === true);
    const lookers = remoteView.lookers();
    if (r.ok && lookers.length) { try { remoteSessions.broadcast({ type: 'view.crew', at: r.at, paused: r.paused, bodies: r.bodies }, lookers); } catch (e) { failNote('remote.index.crewBroadcast', e); } }
    respondJson(res, r.ok ? 200 : 409, { ok: r.ok, error: r.error });
  }

  async function handleRemoteEnable(req, res) {
    let b; try { b = JSON.parse(await readBody(req, 1024)) || {}; } catch (_) { return respondJson(res, 400, { ok: false, error: 'bad request' }); }
    const on = b.on === true;
    if (on && !remoteDevices.enabled() && !deskGate(req, res, 'remote-enable', '', { relay: REMOTE_RELAY_URL || (REMOTE_LAN_ON ? 'the local network' : '') })) return;
    const saved = remoteDevices.setEnabled(on);
    if (!saved.ok) return respondJson(res, 500, { ok: false, error: 'could not save the Remote switch (' + saved.error + ')' });
    try {
      if (on) await remoteStartDoors();
      else await remoteStopDoors();
    } catch (e) { return respondJson(res, 500, Object.assign(remoteSnapshot(), { ok: false, error: 'Remote is on but the network door could not open: ' + ((e && e.message) || e) })); }
    respondJson(res, 200, remoteSnapshot());
  }

  async function handleRemotePair(req, res) {
    let b; try { b = JSON.parse(await readBody(req, 1024)) || {}; } catch (_) { b = {}; }
    if (!remoteDevices.enabled()) return respondJson(res, 409, { ok: false, error: 'switch Remote on first' });
    const remoteRelay = getRemoteRelay();
    if (!remoteRelay && !remoteLan.info().listening) return respondJson(res, 409, { ok: false, error: 'this build has no relay set up yet, so a phone has no way to reach this station' });
    if (!deskGate(req, res, 'remote-pair', '', {})) return;
    let p; try { p = remoteDevices.startPairing({ name: b.name }); } catch (e) { return respondJson(res, 500, { ok: false, error: (e && e.message) || String(e) }); }
    const urls = remoteLanUrls();
    const blob = remoteCrypto.b64u(Buffer.from(JSON.stringify(Object.assign({ v: remoteCrypto.VERSION, i: p.stationId, s: p.stationPub, p: p.pairingId, c: p.secret },
      remoteRelay ? { r: REMOTE_RELAY_URL } : { u: urls }))));
    const pairUrl = remoteRelay ? REMOTE_RELAY_URL + '/#pair=' + blob : (urls.length ? urls[0] + '/remote/app/#pair=' + blob : null);
    respondJson(res, 200, {
      ok: true, pairingId: p.pairingId, code: p.code, secret: p.secret, stationId: p.stationId, stationPub: p.stationPub, fingerprint: p.fingerprint,
      expiresAt: p.expiresAt, urls, relay: remoteRelay ? REMOTE_RELAY_URL : null, pairBlob: blob, pairUrl
    });
  }

  async function handleRemoteDevice(req, res) {
    let b; try { b = JSON.parse(await readBody(req, 1024)) || {}; } catch (_) { return respondJson(res, 400, { ok: false, error: 'bad request' }); }
    const devRow = remoteDevices.list().find(d => d.id === String(b.deviceId || ''));
    if (devRow && b.askFirst !== true && devRow.askFirst === true && !deskGate(req, res, 'device-desk-permissions', devRow.id, { name: devRow.name, fingerprint: devRow.fingerprint })) return;
    const r = remoteDevices.setAskFirst(String(b.deviceId || ''), b.askFirst === true);
    if (!r.ok) return respondJson(res, r.error === 'no such device' ? 404 : 500, { ok: false, error: r.error });
    respondJson(res, 200, remoteSnapshot());
  }

  async function handleRemoteActivate(req, res) {
    let b; try { b = JSON.parse(await readBody(req, 1024)) || {}; } catch (_) { return respondJson(res, 400, { ok: false, error: 'bad request' }); }
    const devRow = remoteDevices.list().find(d => d.id === String(b.deviceId || ''));
    if (!devRow) return respondJson(res, 404, { ok: false, error: 'no such device' });
    if (devRow.pending === true && !deskGate(req, res, 'device-activate', devRow.id, { name: devRow.name, fingerprint: devRow.fingerprint })) return;
    const r = remoteDevices.activate(devRow.id);
    if (!r.ok) return respondJson(res, r.error === 'no such device' ? 404 : 500, { ok: false, error: r.error });
    respondJson(res, 200, remoteSnapshot());
  }

  async function handleRemoteRevoke(req, res) {
    let b; try { b = JSON.parse(await readBody(req, 1024)) || {}; } catch (_) { return respondJson(res, 400, { ok: false, error: 'bad request' }); }
    const id = String(b.deviceId || '');
    const r = remoteDevices.revoke(id);
    remoteSessions.endDevice(id);
    const remoteRelay = getRemoteRelay();
    if (remoteRelay) remoteRelay.kickDevice(id);
    if (r.ok) remoteHost.stopDevice(id);
    if (r.ok) remoteVoice.forget(id);
    if (r.ok) { const f = remotePush.forget(id); if (!f.ok) failNote('remote.index.pushForget', new Error(f.error)); }
    if (!r.ok) return respondJson(res, r.error === 'no such device' ? 404 : 500, { ok: false, error: r.error });
    respondJson(res, 200, remoteSnapshot());
  }

  return {
    routes: [
      { m: 'GET', exact: '/api/remote/recent', h: handleRemoteRecent },
      { m: 'GET', exact: '/api/remote/view', h: handleRemoteViewWant },
      { m: 'POST', exact: '/api/remote/view', h: handleRemoteViewPut },
      { m: 'POST', exact: '/api/remote/view/crew', h: handleRemoteViewCrew },
      { m: 'GET', exact: '/api/remote', h: handleRemoteStatus },
      { m: 'POST', exact: '/api/remote/enable', h: handleRemoteEnable },
      { m: 'POST', exact: '/api/remote/pair', h: handleRemotePair },
      { m: 'POST', exact: '/api/remote/revoke', h: handleRemoteRevoke },
      { m: 'POST', exact: '/api/remote/activate', h: handleRemoteActivate },
      { m: 'POST', exact: '/api/remote/device', h: handleRemoteDevice }
    ]
  };
}

module.exports = { makeRemoteRoutes };
