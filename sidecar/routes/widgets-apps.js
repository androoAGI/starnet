/* sidecar/routes/widgets-apps.js — Widget rail readouts/config and Apps window routes. */
'use strict';

function makeWidgetsAppsRoutes(deps) {
  const {
    crypto, readBody, redact, connectors, liveServiceKeys, widgetTools, widgetsDeleting,
    getCronJobs, cronDriver, withCronWrite, apps, isRoutinesOn, makePluginStore, appDataStore
  } = deps;

  function widgetSources() {
    const out = connectors.list().map(c => ({
      kind: 'connector', id: c.id, label: redact(c.label || c.id),
      state: !c.enabled ? 'disabled' : c.authRequired ? 'sign-in required' : c.state,
      available: c.enabled !== false && ['up', 'cached'].includes(c.state) && !c.authRequired
    }));
    for (const k of liveServiceKeys()) if (k && k.key) out.push({
      kind: 'servicekey', id: k.envVar,
      label: redact(k.name), state: k.enabled === false ? 'disabled' : 'configured', available: k.enabled !== false
    });
    out.push({ kind: 'agent', id: 'starnet', label: 'StarNet', state: 'available', available: true });
    return out;
  }

  function handleWidgetsList(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    const sources = widgetSources();
    res.end(JSON.stringify({
      widgets: widgetTools.list().map(w => {
        if (!w.config) return w;
        const s = sources.find(x => x.kind === w.config.source.kind && x.id === w.config.source.id);
        return Object.assign({}, w, { sourceState: s ? s.state : 'removed' });
      })
    }));
  }

  function handleWidgetSources(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ sources: widgetSources() }));
  }

  async function widgetCommand(req, res, command) {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      const body = JSON.parse(await readBody(req, 8192));
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid widget request');
      return json(200, await command(body));
    } catch (e) { return json(400, { error: redact(String(e.message || e)).slice(0, 300) }); }
  }

  function handleWidgetConfigure(req, res) {
    return widgetCommand(req, res, async body => {
      const source = widgetSources().find(s => s.kind === body.source?.kind && s.id === body.source?.id);
      if (!source || !source.available) throw new Error('This app is unavailable. Connect it before creating a widget.');
      const id = body.id || ('w-' + crypto.randomBytes(10).toString('hex'));
      const widget = await widgetTools.configure(Object.assign({}, body, { id }), { kind: source.kind, id: source.id, label: source.label });
      return { widget };
    });
  }

  function handleWidgetRemove(req, res) {
    return widgetCommand(req, res, async body => {
      const id = String(body.id || '');
      if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(id)) throw new Error('Invalid widget id');
      if (widgetsDeleting.has(id)) throw new Error('Widget deletion is already in progress.');
      widgetsDeleting.add(id);
      try {
        for (const job of getCronJobs().filter(j => j.meta?.widgetId === id)) {
          const lease = cronDriver.leases.get(job.id); if (lease?.ac) lease.ac.abort();
        }
        await withCronWrite(jobs => jobs.filter(j => j.meta?.widgetId !== id));
        await widgetTools.remove(id); return { ok: true };
      } finally { widgetsDeleting.delete(id); }
    });
  }

  function handleWidgetRequest(req, res) {
    return widgetCommand(req, res, async body => {
      const widget = widgetTools.list().find(w => w.id === body.id && w.config);
      if (!widget) throw new Error('Widget no longer exists.');
      const source = widgetSources().find(s => s.kind === widget.config.source.kind && s.id === widget.config.source.id);
      if (!source?.available) throw new Error('The source app is unavailable. Reconnect it to refresh this widget.');
      return { prompt: widgetTools.instruction(widget.id), widget };
    });
  }

  async function appsBody(req, res, max) {
    try { return JSON.parse(await readBody(req, max || (1 << 16), res)) || {}; }
    catch (e) { if (!res.headersSent) { res.writeHead(400); res.end('bad json'); } return null; }
  }
  const appsJson = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

  async function handleAppsList(req, res) {
    let list = [];
    try { list = await apps.list(); } catch (e) { return appsJson(res, 500, { error: 'could not read apps: ' + ((e && e.message) || e) }); }
    return appsJson(res, 200, { apps: list, routinesOn: isRoutinesOn() });
  }

  async function handleAppsCreate(req, res) {
    const body = await appsBody(req, res); if (!body) return;
    try { const made = await apps.create({ name: body.name, description: body.description, workflowResults: body.workflowResults === true }); return appsJson(res, 200, { ok: true, app: await apps.describe(made.id) }); }
    catch (e) { return appsJson(res, 400, { ok: false, error: (e && e.message) || String(e) }); }
  }

  async function handleAppsDelete(req, res) {
    const body = await appsBody(req, res); if (!body) return;
    try { await apps.remove(body.id); return appsJson(res, 200, { ok: true }); }
    catch (e) { return appsJson(res, 400, { ok: false, error: (e && e.message) || String(e) }); }
  }

  async function handleAppsSchedule(req, res) {
    const body = await appsBody(req, res); if (!body) return;
    try {
      const out = await apps.schedule(body.id, { every: body.every, task: body.task });
      return appsJson(res, 200, Object.assign({ ok: true }, out, { app: await apps.describe(String(body.id)) }));
    } catch (e) { return appsJson(res, 400, { ok: false, error: (e && e.message) || String(e) }); }
  }

  async function handleAppsRename(req, res) {
    const body = await appsBody(req, res); if (!body) return;
    try { const meta = await apps.rename(body.id, body.name); return appsJson(res, 200, { ok: true, name: meta.name }); }
    catch (e) { return appsJson(res, 400, { ok: false, error: (e && e.message) || String(e) }); }
  }

  async function handleAppsDeliver(req, res) {
    const body = await appsBody(req, res, 4096); if (!body) return;
    try {
      const delivery = await deps.workflowDelivery.deliver(body);
      return appsJson(res, 200, { ok: true, delivery });
    } catch (e) { return appsJson(res, 400, { ok: false, error: (e && e.message) || String(e) }); }
  }

  async function handleAppsStore(req, res) {
    const body = await appsBody(req, res, 512 << 10); if (!body) return;
    let id;
    try {
      const app = await apps.need(body.id);
      if (body.appCreatedAt !== undefined && body.appCreatedAt !== app.meta.createdAt)
        return appsJson(res, 409, { ok: false, error: 'The selected app has changed. Choose it again.' });
      id = app.id;
    } catch (e) { return appsJson(res, 404, { ok: false, error: (e && e.message) || String(e) }); }
    const op = String(body.op || '');
    if (op !== 'keys' && typeof body.key !== 'string') return appsJson(res, 400, { ok: false, error: 'a store key must be text' });
    if (op === 'get' && body.key === apps.RESULTS_KEY) {
      try { return appsJson(res, 200, { ok: true, value: await apps.dataGet(id, body.key) }); }
      catch (e) { return appsJson(res, 500, { ok: false, error: 'Could not read the workflow results.' }); }
    }
    if ((op === 'set' || op === 'delete') && (body.key === apps.META_KEY || body.key === apps.RESULTS_KEY)) return appsJson(res, 400, { ok: false, error: 'that key is kept by the station' });
    if (op === 'clear') return appsJson(res, 400, { ok: false, error: 'unknown store operation' });
    const store = makePluginStore({ store: appDataStore });
    let r;
    try { r = await store.op(id, op, body.key, body.value); } catch (e) { return appsJson(res, 500, { ok: false, error: (e && e.message) || String(e) }); }
    return appsJson(res, r.ok ? 200 : 400, r);
  }

  return {
    widgetRoutes: [
      { m: 'GET', exact: '/api/widgets', h: handleWidgetsList },
      { m: 'GET', exact: '/api/widgets/sources', h: handleWidgetSources },
      { m: 'POST', exact: '/api/widgets/configure', h: handleWidgetConfigure },
      { m: 'POST', exact: '/api/widgets/remove', h: handleWidgetRemove },
      { m: 'POST', exact: '/api/widgets/request', h: handleWidgetRequest }
    ],
    appRoutes: [
      { m: 'GET', exact: '/api/apps', h: handleAppsList },
      { m: 'POST', exact: '/api/apps', h: handleAppsCreate },
      { m: 'POST', exact: '/api/apps/delete', h: handleAppsDelete },
      { m: 'POST', exact: '/api/apps/rename', h: handleAppsRename },
      { m: 'POST', exact: '/api/apps/schedule', h: handleAppsSchedule },
      { m: 'POST', exact: '/api/apps/deliver', h: handleAppsDeliver },
      { m: 'POST', exact: '/api/apps/store', h: handleAppsStore }
    ],
    routes: [
      { m: 'GET', exact: '/api/widgets', h: handleWidgetsList },
      { m: 'GET', exact: '/api/widgets/sources', h: handleWidgetSources },
      { m: 'POST', exact: '/api/widgets/configure', h: handleWidgetConfigure },
      { m: 'POST', exact: '/api/widgets/remove', h: handleWidgetRemove },
      { m: 'POST', exact: '/api/widgets/request', h: handleWidgetRequest },
      { m: 'GET', exact: '/api/apps', h: handleAppsList },
      { m: 'POST', exact: '/api/apps', h: handleAppsCreate },
      { m: 'POST', exact: '/api/apps/delete', h: handleAppsDelete },
      { m: 'POST', exact: '/api/apps/rename', h: handleAppsRename },
      { m: 'POST', exact: '/api/apps/schedule', h: handleAppsSchedule },
      { m: 'POST', exact: '/api/apps/deliver', h: handleAppsDeliver },
      { m: 'POST', exact: '/api/apps/store', h: handleAppsStore }
    ]
  };
}

module.exports = { makeWidgetsAppsRoutes };
