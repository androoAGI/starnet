/* sidecar/routes/hooks-plugins.js — Shell hooks and in-process/isolated plugins lifecycle routes. */
'use strict';

const deskProofMod = require('../deskproof.js');

function makeHooksPluginsRoutes(deps) {
  const {
    readBody, failNote, deskGate,
    hookSpine, shellHooks, getHooksInstalled, HOOKS_FILE,
    pluginLoader, getPluginsLoaded, PLUGINS_DIR, pluginRuntime, pluginStore,
    reloadExtensions
  } = deps;

  async function handleHooksCreate(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const event = String((body && body.event) || '').trim();
    if (hookSpine.events().indexOf(event) < 0) return json(400, { error: 'unknown event — pick one of: ' + hookSpine.events().join(', ') });
    const hookCommand = String((body && body.command) || '').trim();
    if (hookCommand && !deskGate(req, res, 'hook-allow', event + '\n' + hookCommand, { event, command: deskProofMod.cutPoints(hookCommand, 900) })) return;
    const r = await shellHooks.create({ event, command: (body && body.command) || '', name: (body && body.name) || '' });
    if (!r.ok) return json(400, { error: r.error });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'created, but could not start it: ' + ((e && e.message) || e) }); }
    return json(200, { ok: true, active: getHooksInstalled().installed.length });
  }

  async function handleHooksDelete(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const event = String((body && body.event) || '').trim();
    const command = String((body && body.command) || '').trim();
    if (!event || !command) return json(400, { error: 'event and command are required' });
    if (!(await shellHooks.remove(event, command))) return json(404, { error: 'no such hook' });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'deleted, but reload failed: ' + ((e && e.message) || e) }); }
    return json(200, { ok: true, active: getHooksInstalled().installed.length });
  }

  async function handlePluginsCreate(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const r = await pluginLoader.scaffold({ id: (body && body.id) || '', name: (body && body.name) || '', description: (body && body.description) || '' });
    if (!r.ok) return json(400, { error: r.error });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'created, but could not load it: ' + ((e && e.message) || e) }); }
    return json(200, { ok: true, id: r.id, active: getPluginsLoaded().loaded.length });
  }

  async function handlePluginsDelete(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const id = String((body && body.id) || '').trim();
    if (!id) return json(400, { error: 'id is required' });
    if (!(await pluginLoader.destroy(id))) return json(404, { error: 'no such plugin' });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'deleted, but reload failed: ' + ((e && e.message) || e) }); }
    return json(200, { ok: true, active: getPluginsLoaded().loaded.length });
  }

  async function handleHooksRevoke(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const event = String((body && body.event) || '').trim();
    const command = String((body && body.command) || '').trim();
    if (!event || !command) return json(400, { error: 'event and command are required' });
    if (!(await shellHooks.revoke(event, command))) return json(404, { error: 'that hook was not approved' });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'revoked, but re-install failed: ' + ((e && e.message) || e) }); }
    const hi = getHooksInstalled();
    return json(200, { ok: true, active: hi.installed.length, pending: hi.pending.length });
  }

  async function handlePluginsRevoke(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const id = String((body && body.id) || '').trim();
    if (!id) return json(400, { error: 'id is required' });
    if (!(await pluginLoader.revoke(id))) return json(404, { error: 'that plugin was not approved' });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'revoked, but re-load failed: ' + ((e && e.message) || e) }); }
    const pl = getPluginsLoaded();
    return json(200, { ok: true, active: pl.loaded.length, pending: pl.pending.length });
  }

  async function handlePluginsList(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let found = { plugins: [], errors: [] };
    try { found = await pluginLoader.discover(); } catch (e) { failNote('plugins.list.discover', e); }
    let pending = [];
    try { pending = await pluginLoader.listPending(); } catch (e) { failNote('plugins.list.pending', e); }
    const pluginsLoaded = getPluginsLoaded();
    const live = new Set(pluginsLoaded.loaded.map(p => p.id));
    const pend = new Set(pending.map(p => p.id));
    return json(200, {
      dir: PLUGINS_DIR,
      plugins: found.plugins.map(p => ({
        id: p.id, name: p.name, version: p.version, description: p.description,
        active: live.has(p.id) && !pend.has(p.id), pending: pend.has(p.id), digest: p.digest, findings: p.findings || null,
        hasCode: !!p.main, screens: p.screens || [],
        tools: ((pluginsLoaded.loaded.find(x => x.id === p.id) || {}).tools) || [],
        process: p.main && live.has(p.id) ? pluginRuntime.status(p.id) : null
      })),
      errors: (found.errors || []).concat(pluginsLoaded.errors || [])
    });
  }

  async function handlePluginsStore(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 512 << 10, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const id = String((body && body.id) || '').trim();
    let rec = null;
    try { rec = await pluginLoader.approvedRecord(id); } catch (_) { rec = null; }
    if (!rec) return json(409, { ok: false, error: 'that plugin is not approved as it is on disk right now' });
    let r;
    try { r = await pluginStore.op(id, String((body && body.op) || ''), body && body.key, body && body.value); }
    catch (e) { return json(500, { ok: false, error: 'the plugin store could not be written: ' + ((e && e.message) || e) }); }
    return json(r.ok ? 200 : 400, r);
  }

  async function handlePluginsCall(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 512 << 10, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const id = String((body && body.id) || '').trim();
    const fn = String((body && body.fn) || '').trim();
    let rec = null;
    try { rec = await pluginLoader.approvedRecord(id); } catch (_) { rec = null; }
    if (!rec) return json(409, { ok: false, error: 'that plugin is not approved as it is on disk right now' });
    if (!rec.main) return json(400, { ok: false, error: 'this plugin has no backend code' });
    try { return json(200, { ok: true, value: await pluginRuntime.callHandler(id, fn, body && body.args) }); }
    catch (e) { return json(400, { ok: false, error: String((e && e.message) || e).slice(0, 2000) }); }
  }

  async function handlePluginsAllow(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const id = String((body && body.id) || '').trim();
    const digest = String((body && body.digest) || '').trim();
    if (!id || !digest) return json(400, { error: 'id and digest are required' });
    let found;
    try { found = await pluginLoader.discover(); } catch (_) { found = { plugins: [] }; }
    const match = found.plugins.find(p => p.id === id);
    if (!match) return json(404, { error: 'no such plugin installed: ' + id });
    if (match.digest !== digest) return json(409, { error: 'this plugin changed since you read it — re-read /api/plugins and approve the current code', digest: match.digest });
    if (!deskGate(req, res, 'plugin-allow', id + '@' + digest, { name: deskProofMod.cutPoints(String(match.name || id), 60), digest: digest.slice(0, 16) })) return;
    if (!(await pluginLoader.allow(id, digest))) return json(500, { error: 'could not persist the approval' });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'approved, but re-load failed: ' + ((e && e.message) || e) }); }
    const pl = getPluginsLoaded();
    return json(200, { ok: true, active: pl.loaded.length, pending: pl.pending.length });
  }

  async function handleHooksList(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let cfg = { hooks: [], errors: [] };
    try { cfg = await shellHooks.load(); } catch (e) { failNote('hooks.list.load', e); }
    let pending = [];
    try { pending = await shellHooks.listPending(); } catch (e) { failNote('hooks.list.pending', e); }
    const hooksInstalled = getHooksInstalled();
    const live = new Set(hooksInstalled.installed.map(h => h.event + ' ' + h.command));
    return json(200, {
      events: hookSpine.events(),
      hooks: cfg.hooks.map(h => ({ event: h.event, command: h.command, name: h.name, active: live.has(h.event + ' ' + h.command) })),
      pending: pending.map(h => ({ event: h.event, command: h.command, name: h.name })),
      errors: (cfg.errors || []).concat(hooksInstalled.errors || []),
      file: HOOKS_FILE
    });
  }

  async function handleHooksAllow(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 16, res)); }
    catch (e) { if (res.headersSent) return; res.writeHead(400); return res.end('bad json'); }
    const event = String((body && body.event) || '').trim();
    const command = String((body && body.command) || '').trim();
    if (!event || !command) return json(400, { error: 'event and command are required' });
    let cfg;
    try { cfg = await shellHooks.load(); } catch (_) { cfg = { hooks: [] }; }
    const match = cfg.hooks.find(h => h.event === event && h.command === command);
    if (!match) return json(404, { error: 'no such hook in hooks.json — this route approves a configured hook, it never adds one' });
    if (!deskGate(req, res, 'hook-allow', event + '\n' + command, { event, command: deskProofMod.cutPoints(command, 900) })) return;
    if (!(await shellHooks.allow(event, command))) return json(500, { error: 'could not persist the approval' });
    try { await reloadExtensions(); }
    catch (e) { return json(500, { error: 'approved, but re-install failed: ' + ((e && e.message) || e) }); }
    const hi = getHooksInstalled();
    return json(200, { ok: true, active: hi.installed.length, pending: hi.pending.length });
  }

  return {
    routes: [
      { m: 'GET', exact: '/api/hooks', h: handleHooksList },
      { m: 'POST', exact: '/api/hooks/allow', h: handleHooksAllow },
      { m: 'POST', exact: '/api/hooks/revoke', h: handleHooksRevoke },
      { m: 'POST', exact: '/api/hooks/create', h: handleHooksCreate },
      { m: 'POST', exact: '/api/hooks/delete', h: handleHooksDelete },
      { m: 'GET', exact: '/api/plugins', h: handlePluginsList },
      { m: 'POST', exact: '/api/plugins/allow', h: handlePluginsAllow },
      { m: 'POST', exact: '/api/plugins/revoke', h: handlePluginsRevoke },
      { m: 'POST', exact: '/api/plugins/create', h: handlePluginsCreate },
      { m: 'POST', exact: '/api/plugins/delete', h: handlePluginsDelete },
      { m: 'POST', exact: '/api/plugins/store', h: handlePluginsStore },
      { m: 'POST', exact: '/api/plugins/call', h: handlePluginsCall }
    ]
  };
}

module.exports = { makeHooksPluginsRoutes };
