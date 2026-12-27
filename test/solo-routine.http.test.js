/* node test/solo-routine.http.test.js — A ROUTINE RUNS ONE AGENT ALONE, on the real sidecar, through the chain the reporter ran.

   THE REPORT (community, 2026-11-30): "scheduled routines not delivering clips". The Commander asked the lead in COMMS to put
   their workflow on a schedule; the lead made routines; each fire "couldn't access the workflow-start or delegation tools" and
   came back green with nothing published. test/solo-routine.test.js holds the wording and each reader with injected facts. This
   file holds the WIRING those tests cannot see (an injected fact hides a missing one):

     1. THE LEAD, no workflow line on the floor: routine.create's description on the wire says a routine is one agent alone
        and names station.start_line; its answer carries no hint (nothing to mistake it for).
     2. THE LEAD, a two-step line saved on the floor: the same call's answer says the routine runs alone, counts the line off
        the saved floor and names station.start_line.
     3. THAT ROUTINE, Run Now (the scheduled fire's own posture): the run holds none of the lead's tools, its ground-truth
        note says it runs alone and names the step that works, and its search for delegation is answered with the cause where
        it used to get "No hidden tool matched". This station runs under Full Power, so the note is proven where no floor
        power is missing at all.
     4. A ROUTINE THAT BELONGS TO THE LINE (runsLine), Run Now: neither its entry run nor the next step is told it runs alone.

   Zero spend: the provider is a local fake that scripts the tool calls. Hermetic: SidecarFixture's scratch profile. */
'use strict';
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { model, sleep } = require('./helpers/desk-station.js');
const { lineStation, publishFloor } = require('./helpers/saved-floor.js');
const Save = require('../frontend/app/save.js');
const Solo = require('../sidecar/capability/solo-routine.js');

const MODEL = 'solo/model';
const words = m => typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.map(p => (p && p.text) || '').join('') : '');
const users = b => (b.messages || []).filter(m => m && m.role === 'user').map(words).join('\n');
const system = b => (b.messages || []).filter(m => m && m.role === 'system').map(words).join('\n');
const toolTexts = b => (b.messages || []).filter(m => m && m.role === 'tool').map(words);
const toolNames = b => (b.tools || []).map(t => t && t.function && t.function.name);
const ALONE = 'This routine runs you ALONE';

(async () => {
  // the fake model: a lead asked to schedule calls routine_create; a routine told to hand work on searches for delegation
  const fake = await model(MODEL, (b, toolTurns) => {
    const u = users(b);
    // a routine's run carries its own prompt (MARK=SOLO) as the user turn: it searches, then calls the lead's tool by name anyway
    if (/MARK=SOLO/.test(u)) return toolTurns === 0 ? { name: 'tool_search', args: { query: 'delegate this to the editor' } }
      : toolTurns === 1 ? { name: 'team_dispatch', args: { agentId: 'beta', task: 'Edit the cut.' } } : { text: 'I could not hand this on.' };
    const lead = /LEADRUN name=([a-z ]+);/.exec(u);
    if (lead) return toolTurns === 0 ? { name: 'routine_create', args: { name: lead[1], agentId: 'agent', schedule: '0 0 1 1 *',
      prompt: 'Start the clipping workflow and hand the cut to the editor. MARK=SOLO' } } : { text: 'scheduled' };
    return { text: 'ok' };
  });
  const fixture = SidecarFixture.create({ prefix: 'solo-routine-', env: {
    SKYNET_OPENROUTER_BASE: fake.base, STARNET_OPENROUTER_BASE: fake.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-solo', STARNET_OPENROUTER_KEY: 'sk-or-v1-solo',
    SKYNET_DEFAULT_MODEL: MODEL, STARNET_DEFAULT_MODEL: MODEL, SKYNET_AUX_BUDGET: '0', SKYNET_FULL_ACCESS: '1', STARNET_FULL_ACCESS: '1',
    STARNET_BUDGET_PER_DAY: '0', STARNET_CREDITS_URL: '', STARNET_CLOUD_URL: '', STARNET_LIVE_PRICES: '0', STARNET_REFLECTION: '0', STARNET_STUDY: '0',
    STARNET_FAILURE_REVIEW: '0', STARNET_SKILL_REVIEW: '0', STARNET_SKILL_CURATOR: '0', STARNET_THREAD_MINE: '0', STARNET_SCOUT: '0', STARNET_QUEST_REFRESH: '0'
  } });
  const ok = async (method, route, body) => { const r = await fixture.json(method, route, body); A.eq(r.status, 200, method + ' ' + route + ' answers 200 (' + String(r.text).slice(0, 300) + ')'); return r.body; };
  // one COMMS task from the Commander: the browser's run, so the agent is the lead
  const comms = async text => {
    const from = fake.seen.length;
    const r = await fixture.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'agent', model: MODEL, provider: 'openrouter', key: 'sk-or-v1-solo', isTask: true, placed: [], messages: [{ role: 'user', content: text }] }) });
    const events = (await r.text()).trim().split('\n').filter(Boolean).map(s => { try { return JSON.parse(s); } catch (_) { return {}; } });
    A.eq(r.status, 200, 'the COMMS run is accepted');
    A.eq((events.find(e => e.name === 'agent.run.end') || { payload: {} }).payload.reason, 'done', 'and ends done (' + text.slice(0, 40) + ')');
    return fake.seen.slice(from).filter(b => users(b).indexOf(text) >= 0);
  };
  // Run Now, then the requests that fire sent (a routine's run carries its own prompt as the user turn)
  const runNow = async (id, mark, want) => {
    const from = fake.seen.length;
    const r = await fixture.json('POST', '/api/cron/run', { id });
    A.eq(r.status, 200, 'Run Now is accepted (' + mark + ')');
    for (let i = 0; i < 80 && fake.seen.slice(from).filter(b => users(b).indexOf(mark) >= 0).length < want; i++) await sleep(250);
    return fake.seen.slice(from).filter(b => users(b).indexOf(mark) >= 0);
  };
  try {
    await fixture.start();
    await ok('POST', '/api/save', { schema: 'starnet.save', version: Save.CURRENT, updatedAt: Date.now(), _saveRevision: 0, _saveDirty: true, _saveClient: 'solo-fixture',
      agent: { id: 'agent', name: 'Overseer', createdAt: Date.now() }, agents: [], workstreams: [{ id: 'general', history: [] }], activeId: 'general', generalId: 'general' });
    const roster = await ok('POST', '/api/roster', { updatedAt: Date.now(), agents: [
      { agentId: 'agent', name: 'Overseer', provider: 'openrouter', model: MODEL }, { agentId: 'alpha', name: 'Clipper', provider: 'openrouter', model: MODEL },
      { agentId: 'beta', name: 'Editor', provider: 'openrouter', model: MODEL }] });
    A.ok(roster && roster.held !== true, 'the crew is saved');

    /* ---- 1. the lead, no workflow line ---- */
    const first = await comms('LEADRUN name=morning digest; put this on a schedule');
    A.ok(first.length >= 2, 'the lead called the model, then again with the tool\'s answer (' + first.length + ' requests)');
    const createDecl = ((first[0] && first[0].tools) || []).map(t => t.function).find(f => f && f.name === 'routine_create');
    A.ok(createDecl, 'routine_create is on the lead\'s wire (' + toolNames(first[0] || {}).length + ' tools)');
    A.ok(createDecl && /work one agent runs alone on a schedule/.test(createDecl.description) && /For a workflow line use station\.start_line\./.test(createDecl.description),
      'and its description says a routine is one agent alone and names station.start_line');
    A.ok(system(first[0] || {}).indexOf(ALONE) < 0, 'a watched conversation is never told it runs alone');
    const answer1 = toolTexts(first[first.length - 1] || {}).join('\n');
    A.ok(/"ok":true/.test(answer1) && /morning digest/.test(answer1), 'the routine is saved (saw: ' + answer1.slice(0, 200) + ')');
    A.ok(answer1.indexOf('runsAlone') < 0, 'no workflow line on the floor: the answer carries no hint');

    /* ---- 2. the lead, a two-step line on the saved floor ---- */
    await publishFloor(fixture, lineStation({ agents: ['alpha', 'beta'] }), { label: 'the clipping line', client: 'solo-fixture' });
    const second = await comms('LEADRUN name=clip the newest video; put my clipping workflow on a schedule');
    const answer2 = toolTexts(second[second.length - 1] || {}).join('\n');
    A.ok(/"ok":true/.test(answer2), 'the second routine is saved too (saw: ' + answer2.slice(0, 200) + ')');
    const hint = Solo.createHint('Overseer', ['ONE']);   // saved-floor.js lineStation names its line ONE
    A.ok(answer2.indexOf(JSON.stringify(hint).slice(1, -1)) >= 0, 'with a workflow line on the floor the answer says it runs alone, counts the line and names station.start_line (wanted: ' + hint.slice(0, 160) + '… saw: ' + answer2.slice(0, 400) + ')');

    const jobs = (await ok('GET', '/api/cron')).jobs || [];
    const solo = jobs.find(j => /clip the newest video/i.test(j.name || ''));
    A.ok(solo && solo.runsLine !== true, 'the lead\'s routine is a terminal one: it never walks the line (runsLine ' + (solo && solo.runsLine) + ')');

    /* ---- 3. that routine, Run Now ---- */
    const fire = solo ? await runNow(solo.id, 'MARK=SOLO', 3) : [];
    A.ok(fire.length >= 3, 'the routine\'s run called the model, searched, called team.dispatch by name, and was called again (' + fire.length + ' requests)');
    const names = toolNames(fire[0] || {});
    for (const held of ['team_dispatch', 'team_spawn', 'station_start_line', 'station_test_line', 'routine_create']) {
      A.ok(names.length > 0 && names.indexOf(held) < 0, 'a routine\'s run does not hold ' + held + ' (by design: a scheduled run is never a lead)');
    }
    const note = system(fire[0] || {});
    A.ok(/FULL ACCESS is active/.test(note), 'this station runs under Full Access');
    A.ok(note.indexOf(Solo.note().trim()) >= 0, 'and the routine\'s ground-truth note still says it runs alone and names the step that works (saw: …' + note.slice(Math.max(0, note.indexOf('capabilities_ground_truth') - 20), note.indexOf('capabilities_ground_truth') + 700) + ')');
    const answers = toolTexts(fire[fire.length - 1] || {}), found = answers[0] || '', refused = answers[1] || '';
    A.ok(/NOT ON THIS RUN \(these belong to a conversation the Commander starts\): station\.start_line, station\.test_line, team\.dispatch, team\.spawn\./.test(found),
      'its search for delegation is answered with what it does not hold (saw: ' + found.slice(0, 300) + ')');
    A.ok(found.indexOf('ADD A SCHEDULE') >= 0 && found.indexOf('No hidden tool matched') < 0, 'with the step that works, never the dead end');
    A.ok(refused.indexOf('WITHHELD: "team.dispatch" exists but is not available to you on this run, because ' + Solo.gap().why + '. What works instead: ' + Solo.gap().enable + '.') >= 0,
      'and calling team.dispatch by name is refused with the same cause and step, where it used to say only that its capability was not granted (saw: ' + refused.slice(0, 300) + ')');

    /* ---- 4. a routine that belongs to the line ---- */
    const made = await fixture.deskJson('POST', '/api/cron', { name: 'the line on a schedule', prompt: 'Clip the newest upload. MARK=LINE', schedule: '0 0 2 1 *', agentId: 'alpha', runsLine: true });
    A.eq(made.status, 200, 'a line\'s own schedule is saved (' + String(made.text).slice(0, 200) + ')');
    const lineJob = made.body && made.body.job;
    A.ok(lineJob && lineJob.runsLine === true, 'as a routine that runs the line');
    const from = fake.seen.length;
    const lineFire = lineJob ? await runNow(lineJob.id, 'MARK=LINE', 2) : [];
    A.ok(lineFire.length >= 2, 'the line ran both of its steps (' + lineFire.length + ' requests carrying the job)');
    const lineSystems = fake.seen.slice(from).map(system).filter(Boolean);
    A.ok(lineSystems.length >= 2 && lineSystems.every(s => s.indexOf(ALONE) < 0), 'and neither step is told it runs alone: its work is handed on by the line itself');
  } finally {
    await fixture.dispose();
    await fake.close();
  }
  A.report('solo-routine.http');
})().catch(e => { console.error(e); process.exitCode = 1; });
