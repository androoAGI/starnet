/* node test/routine-access.http.test.js — A SCHEDULE'S CARD AND ITS RUN TELL ONE STORY ABOUT ITS ACCESS (0.17 review C5, C6).

   The card compared the model alone. Rename the agent and the card still showed the terminal and the accounts while every run went without
   them; ALLOW IMAGES then asked about images and gave all three back. Change a Full Access agent's model and the card said "access paused"
   while its runs had everything. Both now read sidecar/routine-access.js.

   The real station as the desktop app runs it, a fake model that tries the terminal and then draws, and the page's own card (row() from
   frontend/app/windows/routines.js) painted from GET /api/cron. After each change: what the card says, then what a run really got. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { station, findFile, cleanup } = require('./helpers/desk-station.js');
const { seedActiveStation } = require('./helpers/station.js');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function sse(res, delta, fin) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: fin }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}
// each run (MARK=name in its task): the terminal first, then a picture, then an answer. `mark` is what the next terminal call writes.
async function startModel() {
  const st = { images: 0, mark: '' };
  const srv = http.createServer((req, res) => {
    const json = body => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url.includes('/models')) return json({ data: ['test/model', 'other/model'].map(id => ({ id, context_length: 8000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } })) });
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      const b = JSON.parse(raw || '{}');
      if (Array.isArray(b.modalities) && b.modalities.includes('image')) { st.images++; return json({ choices: [{ message: { images: [{ image_url: { url: 'data:image/png;base64,' + PNG } }] } }] }); }
      const turn = (b.messages || []).filter(m => m && m.role === 'tool').length;
      const call = (name, args) => sse(res, { tool_calls: [{ index: 0, id: 'c' + turn, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
      if (!/MARK=/.test(JSON.stringify(b.messages || [])) || turn > 1) return sse(res, { content: 'done' }, 'stop');
      return turn === 0 ? call('shell_exec', { cmd: 'echo ok> ' + st.mark + '.txt' }) : call('image_generate', { prompt: 'a red sunrise over the station' });
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return Object.assign(st, { base: 'http://127.0.0.1:' + srv.address().port + '/api/v1', close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }) });
}
// the page's own card, and what a person reads on it
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'windows', 'routines.js'), 'utf8');
const row = new Function('esc', 'human', 'fmtRel', 'schedulerArmed', 'runsLine', 'lastResult', 'spendLine', 'failureStreakLine', 'deliveryLine',
  A.fnBody(PAGE, 'function row(j)') + '\nreturn row;')(String, String, String, true, ...Array(5).fill(() => ''));
const says = job => {
  const html = row(job), paused = /⚠ (access paused[^<]*)</.exec(html);
  return { paused: paused ? paused[1] : '', shows: ['⌘ terminal', '⧉ connected tools', '▣ images'].filter(x => html.indexOf('>' + x + '<') >= 0).map(x => x.slice(2)),
    keys: ['review-access', 'allow-images'].filter(k => html.indexOf('data-act="' + k + '"') >= 0) };
};

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'routine-access-'));
  seedActiveStation(ws);
  const llm = await startModel();
  const env = { SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-legit', STARNET_OPENROUTER_KEY: 'sk-or-v1-legit',
    SKYNET_DEFAULT_MODEL: 'test/model', HOME: path.join(ws, '_appdata'), USERPROFILE: path.join(ws, '_appdata') };
  let st = null;
  try {
    st = await station(ws, env, 'desktop');
    // the page's own push: it names the agent it raises (or keeps) at Full Access, and the desk confirms
    const roster = async over => {
      const agent = Object.assign({ agentId: 'agent', name: 'Overseer', system: 'You are the Overseer.', model: 'test/model', provider: 'openrouter', approvalMode: 'ask' }, over);
      const r = await st.viaDesk('POST', '/api/roster', Object.assign({ agents: [agent] }, agent.approvalMode === 'full' ? { raise: ['agent'] } : {}));
      return [r.status, r.body.clamped];
    };
    const job = async id => (await st.call(st.API, 'GET', '/api/cron')).body.jobs.find(j => j.id === id);
    const make = (name, grants) => st.viaDesk('POST', '/api/cron', { name, prompt: 'Draw the morning. MARK=' + name, schedule: 'every 6h', agentId: 'agent', unattendedGrants: grants });
    let runs = 0;
    // what one run really got, and what it said it went without
    const got = async id => {
      const images = llm.images; llm.mark = 'RAN_' + (++runs);
      const r = await st.call(st.CLIENT, 'POST', '/api/cron/run', { id });
      A.eq(r.status, 200, 'RUN NOW is accepted');
      const events = String(r.body).split('\n').map(s => { try { return JSON.parse(s); } catch (_) { return null; } }).filter(Boolean);
      const start = events.find(e => e.name === 'agent.run.start') || { payload: {} };
      return { terminal: !!findFile(ws, llm.mark + '.txt'), images: llm.images - images, without: (start.payload.notices || []).filter(n => /without its unattended grants/.test(n)) };
    };

    // 1. as confirmed: the card shows it and the run has it
    A.eq(await roster({}), [200, undefined], 'an agent that asks first');
    const made = await make('tidy', ['workbench', 'connectors']);
    A.eq(made.status, 200, 'its schedule may use the terminal and the accounts, confirmed at the desk');
    const id = made.body.job.id;
    A.eq(says(await job(id)), { paused: '', shows: ['terminal', 'connected tools'], keys: ['allow-images'] }, 'the card shows both');
    A.eq(await got(id), { terminal: true, images: 0, without: [] }, 'and the run uses the terminal; a picture was never allowed');

    // 2. the agent is renamed: its instructions are no longer the ones confirmed
    A.eq(await roster({ name: 'Captain', system: 'You are the Captain.' }), [200, undefined], 'the agent is renamed');
    A.eq(says(await job(id)), { paused: 'access paused · review instructions', shows: [], keys: ['review-access', 'allow-images'] }, 'the card says its access is paused, and what to review');
    const run2 = await got(id);
    A.eq([run2.terminal, run2.images], [false, 0], 'as the run has it: no terminal');
    A.ok(run2.without.length === 1 && /REVIEW ACCESS/.test(run2.without[0]), 'and the run names the button that gives it back: ' + JSON.stringify(run2.without));

    // 3. ALLOW IMAGES gives back images, and nothing the dialog did not name
    const press = { id, patch: {}, addGrants: ['studio'] };
    const asked = await st.call(st.API, 'POST', '/api/cron/update', press);
    const words = String(asked.body.deskConfirm && asked.body.deskConfirm.summary);
    A.ok(asked.status === 403 && /make images/.test(words) && !/terminal|connected accounts/.test(words), 'the desk asks about images alone: ' + words.slice(0, 160));
    A.eq((await st.viaDesk('POST', '/api/cron/update', press)).status, 200, 'yes');
    const paused = { paused: 'access paused · review instructions', shows: ['images'], keys: ['review-access'] };
    A.eq(says(await job(id)), paused, 'the card shows images, and the rest still paused');
    const run3 = await got(id);
    A.eq([run3.terminal, run3.images], [false, 1], 'the run draws its picture and still has no terminal');
    A.ok(run3.without.length === 1 && /the terminal and your connected accounts/.test(run3.without[0]), 'and says which access it went without: ' + JSON.stringify(run3.without));
    A.eq((await st.viaDesk('POST', '/api/cron/update', press)).body.grantsConfirmed, false, 'pressed again, there is nothing left to ask');

    // 4. a restart keeps both answers apart
    await st.stop(); st = null;
    st = await station(ws, env, 'desktop');
    A.eq(says(await job(id)), paused, 'after a restart the card says the same');
    const run4 = await got(id);
    A.eq([run4.terminal, run4.images], [false, 1], 'and so does the run');

    // 5. REVIEW ACCESS names everything and gives everything back
    const review = { id, patch: {}, keepGrants: true };
    const all = String((await st.call(st.API, 'POST', '/api/cron/update', review)).body.deskConfirm?.summary);
    A.ok(/terminal/.test(all) && /connected accounts/.test(all) && /make images/.test(all), 'the desk names all three: ' + all.slice(0, 200));
    A.eq((await st.viaDesk('POST', '/api/cron/update', review)).body.grantsConfirmed, true, 'yes');
    A.eq(says(await job(id)), { paused: '', shows: ['terminal', 'connected tools', 'images'], keys: [] }, 'nothing is paused any more');
    A.eq(await got(id), { terminal: true, images: 1, without: [] }, 'and the run has it all');

    // 6. Full Access: the run needs no saved access, so nothing is paused when the model changes
    const full = { name: 'Captain', system: 'You are the Captain.', approvalMode: 'full', executionProfile: 'this-computer' };
    A.eq(await roster(full), [200, undefined], 'the agent gets Full Access');
    A.eq(await roster(Object.assign({}, full, { model: 'other/model' })), [200, undefined], 'and then another model');
    const moved = await job(id);
    A.eq(moved.wire.model, 'other/model', 'the schedule follows its agent');
    A.eq(says(moved), { paused: '', shows: ['terminal', 'connected tools', 'images'], keys: [] }, 'no badge');
    A.eq(await got(id), { terminal: true, images: 1, without: [] }, 'and the run keeps its tools, and says nothing is missing');

    // 7. back to asking first, on a model nobody confirmed: now the run does go without, and the card says so
    A.eq(await roster({ name: 'Captain', system: 'You are the Captain.', model: 'other/model' }), [200, undefined], 'the agent asks first again');
    A.eq(says(await job(id)), { paused: 'access paused · review model', shows: [], keys: ['review-access', 'allow-images'] }, 'the card says paused, for the model');
    const run7 = await got(id);
    A.eq([run7.terminal, run7.images, run7.without.length], [false, 0, 1], 'and so does the run');

    // 8. images it had, paused with the rest, are allowed again on their own
    const again = String((await st.call(st.API, 'POST', '/api/cron/update', press)).body.deskConfirm?.summary);
    A.ok(/make images/.test(again) && !/terminal|connected accounts/.test(again), 'the desk asks about images alone: ' + again.slice(0, 160));
    A.eq((await st.viaDesk('POST', '/api/cron/update', press)).body.grantsConfirmed, true, 'yes');
    A.eq(says(await job(id)), { paused: 'access paused · review model', shows: ['images'], keys: ['review-access'] }, 'the card shows them back, and only them');
    const run8 = await got(id);
    A.eq([run8.terminal, run8.images], [false, 1], 'and so has the run');
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + (st ? '\n' + st.child.out().slice(-2000) : ''));
  } finally {
    if (st) await st.stop();
    await llm.close();
    cleanup(ws);
  }
  A.report('routine-access.http.test');
})();
