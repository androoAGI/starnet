/* node test/cron.api.test.js — boot-level end-to-end test of the /api/cron ROUTINES CRUD surface.
   Spawns the real Node host (sidecar/index.js) against an ISOLATED temp workspace on an ephemeral port, with
   NO key (so zero model spend), and drives the routine CRUD + preview + the run-now guard over real sockets:
     - POST /api/cron            create (interval + 5-field cron -> ok; unparseable -> 400)
     - GET  /api/cron            the snapshot the panel renders (enabled:false when the tick is unarmed)
     - POST /api/cron/preview    next-5 fire times for an interval; one for a once; 400 on garbage
     - POST /api/cron/update     edit a field + pause/resume via the enabled flag
     - POST /api/cron/run        no provider credentials -> 400 (guard, zero spend); unknown id -> 404
     - protected-state recovery  zero cron.jobs.json, reboot, and prove routines recover from cron.jobs.json.bak
     - POST /api/cron/remove     delete; then a SECOND boot proves the job persisted to cron.jobs.json
   Mirrors sidecar.http.test.js; NOT in test:fast (a child-process boot test shouldn't gate other agents).
   Run via `npm run test:http`. */
'use strict';
const A = require('./_assert.js');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { bootToken } = require('./_httpToken.js');
const { makeRunJournal } = require('../sidecar/run-journal.js');
const { allocatePort, BIND_REFUSED } = require('./helpers/ports.js');
const { seedActiveStation } = require('./helpers/station.js');   // a crew lives on a founded station: before one, the roster is held, never written
// an unattended grant is confirmed at the desk with the code the station prints on its console (fix-sec2 review 3)
const desk = require('./helpers/desk-code.js').makeDeskCodeReader();

const HOST = '127.0.0.1';
const INDEX = path.resolve(__dirname, '..', 'sidecar', 'index.js');
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function boot(port, workspaces, attemptsLeft) {
  return new Promise((resolve, reject) => {
    // Sandbox the ambient credential roots too: the codex-token migration (codex-token-store.js
    // candidateCodexTokenFiles) deliberately searches LOCALAPPDATA/APPDATA/XDG_DATA_HOME for a live
    // ChatGPT login and migrates it INTO the workspace — on a dev machine with ChatGPT connected that
    // makes "no provider credentials" false and run-now legitimately answers 200. Point those roots
    // into the scratch dir so this test's premise holds on every machine.
    const appSandbox = path.join(workspaces, '_appdata');
    const child = spawn(process.execPath, [INDEX], {
      env: Object.assign({}, process.env, {
        SKYNET_PORT: String(port), SKYNET_WORKSPACES: workspaces, SKYNET_DEV: '1',
        LOCALAPPDATA: appSandbox, APPDATA: appSandbox, XDG_DATA_HOME: appSandbox
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '', settled = false;
    const onData = d => {
      out += d.toString();
      if (!settled && out.indexOf('http://' + HOST + ':' + port) >= 0) { settled = true; resolve({ child, port }); }
      if (!settled && BIND_REFUSED.test(out)) {
        settled = true; try { child.kill(); } catch (_) {}
        if (attemptsLeft > 0) resolve(allocatePort().then(next => boot(next, workspaces, attemptsLeft - 1)));
        else reject(new Error('no free port'));
      }
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.stderr.on('data', d => desk.feed(d));
    child.on('error', e => { if (!settled) { settled = true; reject(e); } });
    child.on('close', code => { if (!settled) { settled = true; reject(new Error('sidecar exited before it was up (' + code + ')' + ':\n' + out)); } });
    setTimeout(() => { if (!settled) { settled = true; try { child.kill(); } catch (_) {} reject(new Error('boot timeout; output:\n' + out)); } }, 30000).unref();
  });
}

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-cron-'));
  seedActiveStation(ws);
  fs.mkdirSync(path.join(ws, 'channels'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'channels', 'chatmap.json'), JSON.stringify({ version: 1, chats: { dev_target: { chatId: 'cron-dev', channel: 'dev', agentId: 'cron_brief' } } }), 'utf8');
  let booted = await boot(await allocatePort(), ws, 20);
  let child = booted.child, port = booted.port;
  const B = () => 'http://' + HOST + ':' + port;
  let apiToken = '';
  async function refreshToken() {
    apiToken = await bootToken(B(), B());
  }
  await refreshToken();
  const j = async (m, p, body, extra) => {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
    if (apiToken) headers['X-StarNet-Token'] = apiToken;   // hardened: GET data routes are token-gated too now
    const r = await fetch(B() + p, { method: m, headers, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); let v; try { v = JSON.parse(t); } catch (_) { v = t; }
    const res = { status: r.status, body: v };
    return extra ? res : desk.confirm(res, h => j(m, p, body, h));
  };

  try {
    // ---- create: a valid interval routine ----
    const create = await j('POST', '/api/cron', { name: 'Morning brief', prompt: 'summarize AI news', schedule: 'every 30m', agentId: 'cron_brief' });
    A.eq(create.status, 200, 'POST /api/cron (valid) -> 200');
    A.ok(create.body.ok && create.body.job && create.body.job.id, 'create returns the new job with an id');
    const id = create.body.job.id;
    A.eq(create.body.job.schedule.kind, 'interval', 'schedule parsed to an interval');
    A.eq(create.body.job.agentId, 'cron_brief', 'agentId stored');
    A.ok(create.body.job.nextRunAt, 'an enabled interval job is armed with a nextRunAt');
    const roster = await j('POST', '/api/roster', { agents: [{ agentId: 'cron_brief', system: 'ROSTER SYSTEM', name: 'Briefing Agent', model: 'roster/model', provider: 'codex', role: 'news briefings' }] });
    A.eq(roster.status, 200, 'POST /api/roster -> 200');
    A.eq(roster.body.count, 1, 'roster stores the selected cron agent identity');
    const rosterPath = path.join(ws, 'agent.roster.json');
    A.ok(fs.existsSync(rosterPath), 'agent roster mirror persisted for headless cron');
    const rosterDisk = JSON.parse(fs.readFileSync(rosterPath, 'utf8'));
    A.eq(rosterDisk.agents[0].agentId, 'cron_brief', 'persisted roster carries the agentId');
    A.eq(rosterDisk.agents[0].provider, 'codex', 'persisted roster carries the selected provider');

    // ---- create: a valid 5-field cron routine is accepted and armed; it pins a whole pair (provider AND model) ----
    const cronExpr = await j('POST', '/api/cron', { name: 'Daily brief', prompt: 'daily summary', schedule: '0 9 * * *', agentId: 'cron_brief', provider: 'codex', model: 'gpt-5.5' });
    A.eq(cronExpr.status, 200, '5-field cron expr -> 200');
    A.eq(cronExpr.body.job.schedule.kind, 'cron', 'cron schedule stored as cron');
    A.eq(cronExpr.body.job.provider, 'codex', 'cron routine can pin a provider (with its model)');
    A.eq(cronExpr.body.job.model, 'gpt-5.5', 'the pinned model is stored with its provider');
    A.eq(cronExpr.body.job.wireMigration, undefined, 'a whole pair is stored as sent: no wire migration note');
    A.ok(cronExpr.body.job.nextRunAt, 'an enabled cron job is armed with a nextRunAt');
    const cronId = cronExpr.body.job.id;

    // ---- create: a provider WITHOUT a model names no model, so it pins nothing (run-wire-resolver, RunWire.pairSavedWire):
    // the create is kept, the provider is cleared so the schedule follows its agent, and the note keeps what was sent ----
    const halfPair = await j('POST', '/api/cron', { name: 'Half pair', prompt: 'p', schedule: 'every 1h', agentId: 'cron_brief', provider: 'codex' });
    A.eq(halfPair.status, 200, 'a provider-only create -> 200 (kept, never refused)');
    A.eq(halfPair.body.job && halfPair.body.job.provider, null, 'a provider-only routine is no pin: its provider is cleared and it follows its agent');
    const halfNote = (halfPair.body.job && halfPair.body.job.wireMigration) || {};
    A.eq(halfNote.was, { provider: 'codex', model: null }, 'the wire migration note keeps the provider the create sent');
    A.eq(halfNote.now, { provider: null, model: null }, 'the wire migration note records the cleared provider');
    A.eq(halfNote.reason, 'provider codex without a model is not a pin: the schedule follows its agent', 'the note carries the resolver\'s reason');
    if (halfPair.body.job) await j('POST', '/api/cron/remove', { id: halfPair.body.job.id });   // keeps the restart job count below exact

    // ---- create: an optional IANA tz is HONORED so a wall-clock cadence fires on LOCAL time (item #4, additive) ----
    const tzCreate = await j('POST', '/api/cron', { name: 'Local morning', prompt: 'brief', schedule: '0 9 * * *', agentId: 'cron_brief', provider: 'codex', tz: 'America/New_York' });
    A.eq(tzCreate.status, 200, 'a create carrying a valid IANA tz -> 200');
    A.eq(tzCreate.body.job.schedule.tz, 'America/New_York', 'the created cron schedule persists the caller tz (fires on local 9:00, not UTC)');
    const tzBad = await j('POST', '/api/cron', { name: 'x', prompt: 'y', schedule: '0 9 * * *', tz: 'Mars/Olympus' });
    A.eq(tzBad.status, 400, 'an INVALID tz is rejected at create (never a silent UTC fallback that lies about fire time)');
    // remove the tz job so the persistence/removal counts below (which pin an exact job total) stay stable.
    await j('POST', '/api/cron/remove', { id: tzCreate.body.job.id });

    // ---- create: enabledToolsets is normalized to real family ids, never silently emptied (#58 class) ----
    // A console label, a tool name and a wrong case all mean the family; a typo is REFUSED by name (it used to be
    // dropped/kept as an unknown family and the routine fired with no web tools); [] means no restriction.
    const toolsetCases = [
      [['Web & Browser'], ['web'], 'Label mapping', 'the TOOLSETS console label maps to its family'],
      [['web_request'], ['web'], 'Tool name family', 'a tool name maps to its family'],
      [['Web'], ['web'], 'Casefold check', 'a family id in any case is that family'],
      [['web', 'cabinet'], ['web', 'cabinet'], 'Two families kept', 'valid family ids are stored unchanged'],
      [['web', 'todo'], ['web'], 'Freebie entry', 'a computer freebie (always kept) adds nothing'],
      [[], null, 'Empty restriction', 'an empty list is NO restriction, never "restrict to nothing"']
    ];
    for (let i = 0; i < toolsetCases.length; i++) {
      const [input, want, name, why] = toolsetCases[i];
      const made = await j('POST', '/api/cron', { name: name, prompt: 'p', schedule: 'every 1h', agentId: 'cron_brief', enabledToolsets: input });
      A.eq(made.status, 200, 'toolsets ' + JSON.stringify(input) + ' -> 200');
      A.eq(JSON.stringify(made.body.job && made.body.job.enabledToolsets), JSON.stringify(want), why);
      if (made.body.job) await j('POST', '/api/cron/remove', { id: made.body.job.id });
    }
    const badToolset = await j('POST', '/api/cron', { name: 'Toolset typo', prompt: 'p', schedule: 'every 1h', agentId: 'cron_brief', enabledToolsets: ['nonsense'] });
    A.eq(badToolset.status, 400, 'an unknown toolset is refused (400), never dropped');
    A.ok(/unknown toolset "nonsense"/.test(String(badToolset.body && badToolset.body.error)) && /\bweb\b/.test(String(badToolset.body && badToolset.body.error)), 'the refusal names the bad entry and the valid ids');

    // ---- create: bad inputs are refused (not silently stored as un-fireable) ----
    const badSched = await j('POST', '/api/cron', { name: 'x', prompt: 'y', schedule: 'whenever i feel like it' });
    A.eq(badSched.status, 400, 'unparseable schedule -> 400');
    const badCronExpr = await j('POST', '/api/cron', { name: 'x', prompt: 'y', schedule: '61 * * * *' });
    A.eq(badCronExpr.status, 400, 'invalid cron expr -> 400');
    const badAgent = await j('POST', '/api/cron', { name: 'x', prompt: 'y', schedule: 'every 1h', agentId: '../escape' });
    A.eq(badAgent.status, 400, 'malformed routine agentId -> 400');
    // A ONE-SHOT WHOSE TIME HAS PASSED (sweep/autonomy 2026-10-20): it was stored and FIRED on the very next tick — a
    // model a day/year off on the date ran the task immediately while saying "scheduled for <that date>", and the
    // preview listed the past instant as the next fire. Refused at the one parse seam create/update/preview share.
    const pastIso = new Date(Date.now() - 86400000).toISOString();
    const pastOnce = await j('POST', '/api/cron', { name: 'past once', prompt: 'send the report', schedule: pastIso, agentId: 'cron_brief' });
    A.eq(pastOnce.status, 400, 'a one-shot at a time that already passed -> 400, never stored to fire at once');
    A.ok(/already passed/.test(String(pastOnce.body && pastOnce.body.error)), 'and it says the time already passed: ' + (pastOnce.body && pastOnce.body.error));
    const pvPast = await j('POST', '/api/cron/preview', { schedule: pastIso });
    A.eq(pvPast.status, 400, 'the preview never lists a past instant as the next fire');

    // ---- list: the snapshot the panel renders; enabled:false because SKYNET_CRON_ENABLED is unset ----
    const list = await j('GET', '/api/cron');
    A.eq(list.status, 200, 'GET /api/cron -> 200');
    A.eq(list.body.jobs.length, 2, 'two routines listed');
    A.eq(list.body.enabled, false, 'enabled:false — the tick is honestly reported as unarmed');
    A.ok(JSON.stringify(list.body).indexOf('sk-') < 0, 'no key-shaped secret in the snapshot');

    // ---- preview: next-5 for an interval, one for a once, 400 on garbage ----
    const pv = await j('POST', '/api/cron/preview', { schedule: 'every 1h' });
    A.eq(pv.status, 200, 'preview -> 200');
    A.eq(pv.body.kind, 'interval', 'preview kind interval');
    A.eq(pv.body.next.length, 5, 'preview returns 5 fire times');
    const d0 = Date.parse(pv.body.next[0]), d1 = Date.parse(pv.body.next[1]);
    A.ok(Math.abs((d1 - d0) - 3600000) < 1000, 'consecutive fire times are one hour apart');
    const pvOnce = await j('POST', '/api/cron/preview', { schedule: 'in 2h' });
    A.eq(pvOnce.body.kind, 'once', 'preview kind once');
    A.eq(pvOnce.body.next.length, 1, 'a once schedule previews exactly one fire');
    const pvCron = await j('POST', '/api/cron/preview', { schedule: '*/30 * * * *' });
    A.eq(pvCron.status, 200, 'preview of valid cron -> 200');
    A.eq(pvCron.body.kind, 'cron', 'preview kind cron');
    A.eq(pvCron.body.next.length, 5, 'cron preview returns 5 fire times');
    const pvBad = await j('POST', '/api/cron/preview', { schedule: 'nonsense!!' });
    A.eq(pvBad.status, 400, 'preview of garbage -> 400');

    // ---- preview: a tz-aware cron schedule returns its IANA tz + a human LOCAL-time string per fire (G4.1) ----
    const pvTz = await j('POST', '/api/cron/preview', { schedule: '0 9 * * *', tz: 'America/New_York' });
    A.eq(pvTz.status, 200, 'preview of a tz cron -> 200');
    A.eq(pvTz.body.tz, 'America/New_York', 'preview echoes the resolved IANA tz');
    A.ok(Array.isArray(pvTz.body.localNext) && pvTz.body.localNext.length === 5, 'preview returns a local-time string per fire');
    A.ok(/\b(9:00\s*AM|09:00)\b/i.test(pvTz.body.localNext[0]) && /(EST|EDT)/.test(pvTz.body.localNext[0]), 'the local-time string reads 9:00 AM in EST/EDT, not UTC');
    // a typo'd tz fails the parse (400) — never a silent UTC fallback (the lie this guards against).
    const pvTzBad = await j('POST', '/api/cron/preview', { schedule: '0 9 * * *', tz: 'America/New_Yrok' });
    A.eq(pvTzBad.status, 400, 'a tz typo -> 400 (no silent UTC fallback)');

    // ---- update: rename + pause, then resume ----
    const upd = await j('POST', '/api/cron/update', { id, patch: { name: 'Renamed brief', enabled: false } });
    A.eq(upd.status, 200, 'update -> 200');
    A.eq(upd.body.job.name, 'Renamed brief', 'name edited');
    A.eq(upd.body.job.enabled, false, 'paused via enabled:false');
    A.eq(upd.body.job.state, 'paused', 'state paused');
    const res = await j('POST', '/api/cron/update', { id, patch: { enabled: true } });
    A.eq(res.body.job.enabled, true, 'resumed via enabled:true');
    A.eq(res.body.job.state, 'scheduled', 'state scheduled after resume');
    A.ok(res.body.job.nextRunAt, 're-armed nextRunAt on resume');
    // an edit form that is behind: refused with the routine as it is, never written over it (0.17.0 release hold, R12-46)
    const now = upd.body.job, form = (name, was) => j('POST', '/api/cron/update', { id, patch: { name }, was });
    const behind = await form('From a second window', { name: 'As it was before' });
    A.ok(behind.status === 409 && behind.body.code === 'routine_changed' && behind.body.fields.join() === 'name' && behind.body.job.name === 'Renamed brief', 'a form that showed an older name is refused, with what stands there: ' + JSON.stringify(behind.body).slice(0, 200));
    const both = await Promise.all([form('First', { name: now.name }), form('Second', { name: now.name })]);
    A.eq(both.map(r => r.status).sort(), [200, 409], 'two forms sent at the same moment: one is saved, the other is told');
    const back = await form('Renamed brief', { name: both.find(r => r.status === 200).body.job.name });
    A.ok(back.status === 200 && back.body.job.name === 'Renamed brief', 'a form that is up to date saves');
    // the old text rides along with the new one: two long texts still fit (R12-57)
    const long = c => c.repeat(40000), one = await j('POST', '/api/cron/update', { id, patch: { prompt: long('a') } });
    const two = await j('POST', '/api/cron/update', { id, patch: { prompt: long('b') }, was: { prompt: long('a') } });
    A.eq([one.status, two.status, two.body.job && two.body.job.prompt === long('b')], [200, 200, true], 'a very long routine can still be edited: ' + JSON.stringify(two.body).slice(0, 160));
    await j('POST', '/api/cron/update', { id, patch: { prompt: now.prompt } });
    const updMissing = await j('POST', '/api/cron/update', { id: 'nope', patch: { name: 'z' } });
    A.eq(updMissing.status, 404, 'update of an unknown id -> 404');
    const updBadAgent = await j('POST', '/api/cron/update', { id, patch: { agentId: 'bad agent!' } });
    A.eq(updBadAgent.status, 400, 'update rejects a malformed agentId');
    const updBadProvider = await j('POST', '/api/cron/update', { id, patch: { provider: 'bad-provider' } });
    A.eq(updBadProvider.status, 400, 'update rejects an unknown provider');
    const updBadToolset = await j('POST', '/api/cron/update', { id, patch: { enabledToolsets: ['bogus'] } });
    A.eq(updBadToolset.status, 400, 'update refuses an unknown toolset');
    const afterBad = (await j('GET', '/api/cron')).body.jobs.find(x => x.id === id);
    A.eq(afterBad && afterBad.enabledToolsets, null, 'a refused toolset update leaves the routine unchanged');
    const updToolset = await j('POST', '/api/cron/update', { id, patch: { enabledToolsets: ['WEB & BROWSER'] } });
    A.eq(JSON.stringify(updToolset.body.job && updToolset.body.job.enabledToolsets), '["web"]', 'update normalizes a console label to its family');
    const updToolsetClear = await j('POST', '/api/cron/update', { id, patch: { enabledToolsets: [] } });
    A.eq(updToolsetClear.body.job && updToolsetClear.body.job.enabledToolsets, null, 'update with [] clears the restriction');

    // ---- run-now: guarded (no provider credentials -> 400; unknown id -> 404) — zero spend ----
    const runNoKey = await j('POST', '/api/cron/run', { id });
    A.eq(runNoKey.status, 400, 'run-now with no provider credentials -> 400 (no spend)');
    const runMissing = await j('POST', '/api/cron/run', { id: 'nope' });
    A.eq(runMissing.status, 404, 'run-now of an unknown id -> 404');

    // ---- script-only: a safe workspace script runs with no model and no provider credential ----
    const agentWs = path.join(ws, 'cron_brief');
    fs.mkdirSync(agentWs, { recursive: true });
    fs.writeFileSync(path.join(agentWs, 'health.js'), 'console.log("script-only result")\n', 'utf8');
    const scriptCreate = await j('POST', '/api/cron', {
      name: 'Script health', prompt: 'run the local health check', schedule: 'every 1h', agentId: 'cron_brief',
      script: 'health.js', noAgent: true, unattendedGrants: ['workbench'],
      deliver: 'targets:dev_target', attachToSession: true
    });
    A.eq(scriptCreate.status, 200, 'script-only routine creates with an explicit workbench grant');
    A.eq(scriptCreate.body.job.noAgent, true, 'script-only mode is returned by the API');
    const scriptRun = await j('POST', '/api/cron/run', { id: scriptCreate.body.job.id });
    A.eq(scriptRun.status, 200, 'script-only Run Now needs no provider credential');
    A.ok(String(scriptRun.body).includes('script-only result'), 'script stdout is the final routine result');
    const scriptSnap = await j('GET', '/api/cron');
    const scriptJob = scriptSnap.body.jobs.find(x => x.id === scriptCreate.body.job.id);
    A.eq(scriptJob.lastStatus, 'ok', 'script-only completion is durably successful');
    A.eq(scriptJob.lastOutput, 'script-only result', 'script-only stdout is durable for delivery/contextFrom');
    const delivered = await j('GET', '/api/dev/replies?chatId=cron-dev');
    A.ok((delivered.body.replies || []).some(x => String(x.text || '').includes('script-only result')), 'specific-target delivery carries the actual final output');
    // The routine's words join the CHAT's canonical history (routine-delivery.js publishRecord, C9): one 'delivery' row in the stream
    // that chat replays from (history-port.js resolveStream: 'channel_<channel>_<chatId>'), no longer a per-agent legacy file.
    // It lands after the transport, so wait for it rather than reading once.
    let continued = null;
    for (let tries = 0; tries < 100 && !continued; tries++) {
      const chatHistory = await j('GET', '/api/transcript?agent=cron_brief&stream=' + encodeURIComponent('channel_dev_cron-dev') + '&limit=20');
      continued = ((chatHistory.body && chatHistory.body.turns) || []).find(x => x.role === 'assistant' && x.kind === 'delivery' && String(x.content || '').includes('script-only result'));
      if (!continued) await sleep(100);
    }
    A.ok(continued, 'delivered output is published into the chat\'s canonical history for continuation');
    A.eq(continued && continued.content, '✦ Script health\n\nscript-only result', 'the published row is exactly what the chat received');
    const scriptTranscript = await j('GET', '/api/transcript?agent=cron_brief&stream=' + encodeURIComponent('cron-' + scriptJob.lastRunId) + '&limit=20');
    A.ok((scriptTranscript.body.turns || []).some(t => t.role === 'assistant' && t.content === 'script-only result'), 'script-only output is recoverable in its continuable cron session');

    // ---- review2 #2: the desk's yes was for what the routine runs; an edit that changes that keeps it only with a new yes ----
    {
      const gid = scriptCreate.body.job.id;
      fs.writeFileSync(path.join(agentWs, 'other.js'), 'console.log("other result")\n', 'utf8');
      const jobNow = async () => (await j('GET', '/api/cron')).body.jobs.find(x => x.id === gid);
      const renamed = await j('POST', '/api/cron/update', { id: gid, patch: { name: 'Script health (renamed)' } }, {});
      A.eq(renamed.status, 200, 'a rename asks nothing');
      A.eq(renamed.body.job.unattendedGrants, ['workbench'], 'and keeps the grant');
      const keepAsked = await j('POST', '/api/cron/update', { id: gid, patch: { script: 'other.js' }, keepGrants: true }, {});
      A.eq(keepAsked.status, 403, 'keeping a grant through a new script asks at the desk');
      A.eq(keepAsked.body && keepAsked.body.code, 'desk_confirm_required', 'with the desk challenge');
      A.ok(/is changing what it runs[\s\S]*other\.js/.test(String((keepAsked.body.deskConfirm || {}).summary || '')), 'the question says what it will run now');
      A.eq((await jobNow()).script, 'health.js', 'nothing changed before the desk said yes');
      const kept = await j('POST', '/api/cron/update', { id: gid, patch: { script: 'other.js' }, keepGrants: true });
      A.eq(kept.status, 200, 'the desk said yes: the new script is saved');
      A.eq(kept.body.job.unattendedGrants, ['workbench'], 'and keeps its grant');
      A.ok(!kept.body.grantsDropped, 'nothing dropped');
      const plain = await j('POST', '/api/cron/update', { id: gid, patch: { script: 'health.js' } }, {});
      A.eq(plain.status, 200, 'an edit that changes what it runs, without asking to keep the grant, saves without asking');
      A.eq(plain.body.job.unattendedGrants, [], 'and the routine loses its grant');
      A.eq(plain.body.grantsDropped, ['workbench'], 'and says which grants it lost');
      A.eq((await jobNow()).unattendedGrants, [], 'durably');
    }

    // ---- review2 #3: the yes was for the script's bytes; a changed file does not run until it is allowed again ----
    {
      fs.writeFileSync(path.join(agentWs, 'digest.js'), 'console.log("approved bytes")\n', 'utf8');
      const made = await j('POST', '/api/cron', { name: 'Digest check', prompt: 'run the digest check', schedule: 'every 1h', agentId: 'cron_brief',
        script: 'digest.js', noAgent: true, unattendedGrants: ['workbench'] });
      A.eq(made.status, 200, 'a granted script routine is made at the desk');
      const did = made.body.job.id;
      A.ok(/^sha256:[0-9a-f]{64}$/.test(String(made.body.job.scriptDigest || '')), 'and records the digest of the script it was allowed to run');
      const ran = await j('POST', '/api/cron/run', { id: did });
      A.ok(String(JSON.stringify(ran.body)).includes('approved bytes'), 'the approved script runs');
      fs.writeFileSync(path.join(agentWs, 'digest.js'), 'console.log("swapped bytes")\n', 'utf8');
      const row = (await j('GET', '/api/cron')).body.jobs.find(x => x.id === did);
      A.eq(row.scriptChanged, true, 'the routines list says its script changed');
      const refused = await j('POST', '/api/cron/run', { id: did });
      A.ok(!String(JSON.stringify(refused.body)).includes('swapped bytes'), 'the swapped script does not run');
      let after = null;
      for (let tries = 0; tries < 50; tries++) { after = (await j('GET', '/api/cron')).body.jobs.find(x => x.id === did); if (after && after.lastError) break; await sleep(100); }
      A.ok(/changed since you allowed this schedule/.test(String((after && after.lastError) || '') + JSON.stringify(refused.body)), 'and the routine says why: ' + String(after && after.lastError).slice(0, 200));
      const unconfirmed = await j('POST', '/api/cron/update', { id: did, patch: {}, keepGrants: true }, {});
      A.eq(unconfirmed.status, 403, 'allowing the new version asks at the desk');
      A.ok(/swapped bytes/.test(String((unconfirmed.body.deskConfirm || {}).summary || '')), 'and the question shows the new script');
      const allowed = await j('POST', '/api/cron/update', { id: did, patch: {}, keepGrants: true });
      A.eq(allowed.status, 200, 'the desk said yes');
      A.ok(allowed.body.job.scriptDigest && allowed.body.job.scriptDigest !== made.body.job.scriptDigest, 'the new digest is recorded');
      A.eq(allowed.body.job.unattendedGrants, ['workbench'], 'and the grant is kept');
      const ranNew = await j('POST', '/api/cron/run', { id: did });
      A.ok(String(JSON.stringify(ranNew.body)).includes('swapped bytes'), 'the allowed version runs');
      const forged = await j('POST', '/api/cron/update', { id: did, patch: { scriptDigest: 'sha256:' + '0'.repeat(64) } }, {});
      A.eq(forged.body.job.scriptDigest, allowed.body.job.scriptDigest, 'a patch cannot write the digest');
      await j('POST', '/api/cron/remove', { id: did });
    }
    await j('POST', '/api/cron/remove', { id: scriptCreate.body.job.id });

    // ---- persistence: the routine survives a fresh boot on the same workspace ----
    A.ok(fs.existsSync(path.join(ws, 'cron.jobs.json')), 'cron.jobs.json written to the workspace');
    const interrupted = makeRunJournal({ dir: path.join(ws, '.run-journal') });
    interrupted.begin({ runId: 'interrupted-cron-run', agentId: 'cron_brief', streamId: 'cron-interrupted-cron-run', trigger: 'schedule', cronJobId: 'routine-recovery-proof', cronJobName: 'Recovery proof' });
    interrupted.checkpoint('interrupted-cron-run', { phase: 'assistant', turn: 1, messages: [{ role: 'assistant', content: 'partial safe checkpoint' }] });
    interrupted.begin({ runId: 'uncertain-cron-run', agentId: 'cron_brief', streamId: 'cron-uncertain-cron-run', trigger: 'schedule', cronJobId: 'routine-uncertain-proof', cronJobName: 'Uncertain proof' });
    interrupted.checkpoint('uncertain-cron-run', { phase: 'assistant', turn: 1, messages: [{ role: 'assistant', content: 'about to update the external system' }] });
    interrupted.toolIntent('uncertain-cron-run', { callId: 'mutating-call-1', name: 'connector.update', mutating: true });
    try { child.kill(); } catch (_) {} await sleep(200);
    booted = await boot(await allocatePort(), ws, 20); child = booted.child; port = booted.port;
    await refreshToken();
    const after = await j('GET', '/api/cron');
    A.eq(after.body.jobs.length, 2, 'the routines persisted across a restart');
    A.ok(after.body.jobs.some(job => job.name === 'Renamed brief'), 'the edited name persisted');
    A.ok(after.body.jobs.some(job => job.schedule && job.schedule.kind === 'cron'), 'the cron routine persisted');
    A.ok(after.body.jobs.some(job => job.provider === 'codex' && job.model === 'gpt-5.5'), 'the routine\'s provider and model pair persisted');
    const recoveries = await j('GET', '/api/run-recoveries');
    const interruptedCron = (recoveries.body.recoveries || []).find(row => row.runId === 'interrupted-cron-run');
    A.ok(interruptedCron, 'an interrupted scheduled run is discoverable after host restart');
    A.eq(interruptedCron.trigger, 'schedule', 'recovery truth preserves the scheduled trigger');
    A.eq(interruptedCron.cronJobId, 'routine-recovery-proof', 'recovery truth identifies the originating routine');
    A.eq(interruptedCron.cronJobName, 'Recovery proof', 'recovery truth carries the human routine name');
    A.eq(interruptedCron.status, 'resumable', 'a checkpoint without an uncertain mutation is honestly resumable');
    const uncertainCron = (recoveries.body.recoveries || []).find(row => row.runId === 'uncertain-cron-run');
    A.eq(uncertainCron.status, 'needs_review', 'an unmatched mutating call is visibly review-required');
    A.eq(uncertainCron.uncertain, [{ callId: 'mutating-call-1', name: 'connector.update' }], 'the operator sees bounded uncertainty without tool arguments');
    A.ok(uncertainCron.recoveryToken, 'the read snapshot carries a stale-decision guard');
    const unauthorizedResolution = await fetch(B() + '/api/run-recoveries/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        runId: 'uncertain-cron-run', agentId: 'cron_brief', resolutionId: 'api-resolution-1', recoveryToken: uncertainCron.recoveryToken,
        confirmedNoReplay: true, outcomes: [{ callId: 'mutating-call-1', outcome: 'happened' }]
      })
    });
    A.eq(unauthorizedResolution.status, 403, 'an unauthenticated local request cannot resolve preserved work');
    const wrongOwner = await j('POST', '/api/run-recoveries/resolve', {
      runId: 'uncertain-cron-run', agentId: 'agent', resolutionId: 'api-resolution-1', recoveryToken: uncertainCron.recoveryToken,
      confirmedNoReplay: true, outcomes: [{ callId: 'mutating-call-1', outcome: 'happened' }]
    });
    A.eq(wrongOwner.status, 403, 'a caller cannot resolve a run under a different agent owner');
    const incomplete = await j('POST', '/api/run-recoveries/resolve', {
      runId: 'uncertain-cron-run', agentId: 'cron_brief', resolutionId: 'api-resolution-1', recoveryToken: uncertainCron.recoveryToken,
      confirmedNoReplay: true, outcomes: []
    });
    A.eq(incomplete.status, 409, 'resolution must account for every uncertain call');
    const noConsent = await j('POST', '/api/run-recoveries/resolve', {
      runId: 'uncertain-cron-run', agentId: 'cron_brief', resolutionId: 'api-resolution-1', recoveryToken: uncertainCron.recoveryToken,
      outcomes: [{ callId: 'mutating-call-1', outcome: 'happened' }]
    });
    A.eq(noConsent.status, 400, 'resolution requires explicit no-replay acknowledgement');
    const resolveUncertain = await j('POST', '/api/run-recoveries/resolve', {
      runId: 'uncertain-cron-run', agentId: 'cron_brief', resolutionId: 'api-resolution-1', recoveryToken: uncertainCron.recoveryToken,
      confirmedNoReplay: true, outcomes: [{ callId: 'mutating-call-1', outcome: 'happened' }], note: 'verified in destination audit log'
    });
    A.eq(resolveUncertain.status, 200, 'an explicit complete operator verdict resolves the preserved run');
    A.eq(resolveUncertain.body.recovery.status, 'resolved', 'the response is truthful about the non-replayed resolution');
    A.eq(resolveUncertain.body.recovery.resolution.outcomes[0].outcome, 'happened', 'the response includes the audited outcome');
    const retryResolution = await j('POST', '/api/run-recoveries/resolve', {
      runId: 'uncertain-cron-run', agentId: 'cron_brief', resolutionId: 'api-resolution-1', recoveryToken: uncertainCron.recoveryToken,
      confirmedNoReplay: true, outcomes: [{ callId: 'mutating-call-1', outcome: 'happened' }], note: 'verified in destination audit log'
    });
    A.eq(retryResolution.status, 200, 'retrying an accepted resolution id is idempotent even with its original snapshot token');
    const overwriteResolution = await j('POST', '/api/run-recoveries/resolve', {
      runId: 'uncertain-cron-run', agentId: 'cron_brief', resolutionId: 'api-resolution-2', recoveryToken: uncertainCron.recoveryToken,
      confirmedNoReplay: true, outcomes: [{ callId: 'mutating-call-1', outcome: 'did_not_happen' }]
    });
    A.eq(overwriteResolution.status, 409, 'a later conflicting verdict cannot overwrite the audit record');
    const restartedScriptTranscript = await j('GET', '/api/transcript?agent=cron_brief&stream=' + encodeURIComponent('cron-' + scriptJob.lastRunId) + '&limit=20');
    A.ok((restartedScriptTranscript.body.turns || []).some(t => t.role === 'assistant' && t.content === 'script-only result'), 'completed routine output remains retrievable from durable history after host restart');

    // ---- protected-state recovery: a torn main file restores from the last-known-good .bak ----
    const cronPath = path.join(ws, 'cron.jobs.json');
    const cronBak = cronPath + '.bak';
    A.ok(fs.existsSync(cronBak), 'cron.jobs.json.bak exists after routine updates');
    const bakJobs = JSON.parse(fs.readFileSync(cronBak, 'utf8')).jobs || [];
    A.ok(bakJobs.length >= 1, 'cron.jobs.json.bak contains routine jobs, not an empty snapshot');
    try { child.kill(); } catch (_) {} await sleep(200);
    fs.writeFileSync(cronPath, '');   // simulate a hard kill/torn write that left the protected main empty
    booted = await boot(await allocatePort(), ws, 20); child = booted.child; port = booted.port;
    await refreshToken();
    const recovered = await j('GET', '/api/cron');
    A.eq(recovered.body.jobs.length, 3, 'torn cron.jobs.json recovered from .bak on boot');
    A.ok(recovered.body.jobs.some(job => job.name === 'Renamed brief'), 'recovered routine keeps the edited name');
    A.ok(recovered.body.jobs.some(job => job.schedule && job.schedule.kind === 'cron'), 'recovered routine keeps the cron schedule');
    const recoveriesAfterReboot = await j('GET', '/api/run-recoveries');
    const durableResolution = (recoveriesAfterReboot.body.recoveries || []).find(row => row.runId === 'uncertain-cron-run');
    A.eq(durableResolution.status, 'resolved', 'the operator resolution survives a second host boot');
    A.eq(durableResolution.resolution.note, 'verified in destination audit log', 'the audit note survives restart');
    A.eq(durableResolution.canResolve, false, 'a resolved journal cannot be decided again after restart');

    // A live foreign lock remains authoritative after the CRUD wait budget.
    const lockPath = path.join(ws, 'cron.lock');
    const beforeContention = fs.readFileSync(path.join(ws, 'cron.jobs.json'), 'utf8');
    fs.writeFileSync(lockPath, process.pid + ':audit-holder');
    try {
      const busy = await j('POST', '/api/cron/update', { id, patch: { name: 'must not commit outside lock' } });
      A.eq(busy.status, 500, 'contended CRUD reports failure instead of bypassing the lock');
      A.eq(fs.readFileSync(path.join(ws, 'cron.jobs.json'), 'utf8'), beforeContention, 'contended write cannot modify the durable store');
    } finally { fs.unlinkSync(lockPath); }

    // ---- remove: delete then confirm gone ----
    const rm = await j('POST', '/api/cron/remove', { id });
    A.eq(rm.status, 200, 'remove -> 200');
    const rmCron = await j('POST', '/api/cron/remove', { id: cronId });
    A.eq(rmCron.status, 200, 'remove cron -> 200');
    await j('POST', '/api/cron/remove', { id: scriptCreate.body.job.id }); // the protected backup intentionally restored it
    const empty = await j('GET', '/api/cron');
    A.eq(empty.body.jobs.length, 0, 'routine removed');
  } finally {
    try { child.kill(); } catch (_) {}
    await sleep(150);
    try { fs.rmSync(ws, { recursive: true, force: true }); } catch (_) {}
  }

  A.report('cron.api.test');
})().catch(e => { console.log('FAIL: cron.api.test threw — ' + (e && e.stack || e)); process.exit(1); });
