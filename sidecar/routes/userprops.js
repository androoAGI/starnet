/* sidecar/routes/userprops.js — player-made props routes (200-always JSON except /image bytes). */
'use strict';

function makeUserPropsRoutes(deps) {
  const { fs, userProps, readBody, readJsonBody, respondJson, failNote } = deps;

  function handleUserPropsList(req, res) {
    let props = [], jobs = [], deleted = [], recent = [];
    try { props = userProps.list(); jobs = userProps.activeJobs(); deleted = userProps.deleted(); recent = userProps.recentJobs(); } catch (e) { failNote('userprops.list', e); }
    return respondJson(res, 200, { props, jobs, deleted, recent });
  }

  function handleUserPropImage(req, res) {
    const q = new URL(req.url, 'http://x').searchParams;
    const file = userProps.imageFile(q.get('id') || '', q.get('view') || undefined);
    if (!file) return respondJson(res, 400, { error: 'bad prop id' });
    let buf;
    try { buf = fs.readFileSync(file); } catch (e) { if (!(e && e.code === 'ENOENT')) failNote('userprops.image', e); return respondJson(res, 404, { error: 'no such prop' }); }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': buf.length });
    return res.end(buf);
  }

  async function handleUserPropGenerate(req, res) {
    const body = await readJsonBody(req, readBody, 4096, res);
    if (body == null) return respondJson(res, 200, { ok: false, code: 'bad_request', message: 'Could not read that request.' });
    let r;
    try { r = await userProps.start(body.noun, body.previewId); }
    catch (e) { failNote('userprops.generate', e); r = { ok: false, code: 'internal', message: 'The station could not start that prop.' }; }
    return respondJson(res, 200, r);
  }

  async function handleUserPropSide(req, res) {
    const body = await readJsonBody(req, readBody, 4096, res);
    if (body == null) return respondJson(res, 200, { ok: false, code: 'bad_request', message: 'Could not read that request.' });
    let r;
    try { r = await userProps.startSide(String(body.id || '')); }
    catch (e) { failNote('userprops.side', e); r = { ok: false, code: 'internal', message: 'The station could not start that side view.' }; }
    return respondJson(res, 200, r);
  }

  async function handleUserPropPreviewStart(req, res) {
    const body = await readJsonBody(req, readBody, 4096, res);
    if (body == null) return respondJson(res, 200, { ok: false, code: 'bad_request', message: 'Could not read that request.' });
    let r;
    try { r = await userProps.startPreview(body.noun); }
    catch (e) { failNote('userprops.preview.start', e); r = { ok: false, code: 'internal', message: 'The station could not start that preview.' }; }
    return respondJson(res, 200, r);
  }

  async function handleUserPropPreview(req, res) {
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
    let r;
    try { r = await userProps.preview(id); }
    catch (e) { failNote('userprops.preview', e); r = { ok: false, code: 'internal', message: 'The station could not read that preview.' }; }
    return respondJson(res, 200, r);
  }

  async function handleUserPropScale(req, res) {
    const body = await readJsonBody(req, readBody, 4096, res);
    if (body == null) return respondJson(res, 200, { ok: false, code: 'bad_request', message: 'Could not read that request.' });
    let r;
    try { r = await userProps.setScale(String(body.id || ''), body.scale); }
    catch (e) { failNote('userprops.scale', e); r = { ok: false, code: 'internal', message: 'The station could not resize that prop.' }; }
    return respondJson(res, 200, r);
  }

  async function handleUserPropDelete(req, res) {
    const body = await readJsonBody(req, readBody, 4096, res);
    if (body == null) return respondJson(res, 200, { ok: false, code: 'bad_request', message: 'Could not read that request.' });
    let r;
    try { r = await userProps.remove(String(body.id || '')); }
    catch (e) { failNote('userprops.delete', e); r = { ok: false, code: 'internal', message: 'The station could not delete that prop.' }; }
    return respondJson(res, 200, r);
  }

  function handleUserPropJob(req, res) {
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
    const job = userProps.job(id);
    return respondJson(res, 200, job ? { ok: true, job } : { ok: false, code: 'not_found', message: 'No such prop job.' });
  }

  return {
    routes: [
      { m: 'GET', qsplit: '/api/userprops', h: handleUserPropsList },
      { m: 'GET', qsplit: '/api/userprops/image', h: handleUserPropImage },
      { m: 'POST', exact: '/api/userprops/generate', h: handleUserPropGenerate },
      { m: 'GET', qsplit: '/api/userprops/job', h: handleUserPropJob },
      { m: 'POST', exact: '/api/userprops/preview', h: handleUserPropPreviewStart },
      { m: 'GET', qsplit: '/api/userprops/preview', h: handleUserPropPreview },
      { m: 'POST', exact: '/api/userprops/scale', h: handleUserPropScale },
      { m: 'POST', exact: '/api/userprops/delete', h: handleUserPropDelete },
      { m: 'POST', exact: '/api/userprops/side', h: handleUserPropSide }
    ]
  };
}

module.exports = { makeUserPropsRoutes };
