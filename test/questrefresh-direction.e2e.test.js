/* node test/questrefresh-direction.e2e.test.js — WHICH GOAL A QUEST REFRESH PLANS FOR (release audit 2026-11-28).

   The goal the Commander TYPES in the quest log (SAVE MY GOAL / CHANGE MY GOAL) is the direction a refresh plans for.
   This boots the REAL sidecar on a local OpenRouter-shaped planner the test can hold and release, and drives the same
   routes the quest log calls. Zero network, zero real key. On test/http.list (child-process boots).

     1. THE TYPED GOAL IS EVIDENCE. With the typed goal as the only thing the station knows, a quest the planner
        grounds in that goal is minted (it used to fail the grounding check: the check did not read the goal the
        planner was shown). A quest that cites nothing the planner was shown is still rejected.
     2. CHANGE MY GOAL OVER AN EXISTING PLAN. A goal path is mirrored (the page's POST /api/goals) and a refresh has run
        under it. The Commander types a different goal: that goal is what this refresh and every later one plans for
        and what the status route reports, through the path being pushed again and through a restart; its quests are
        not filed under the old path's step. A path the Commander focuses AFTERWARDS leads again.
     3. THE GOAL CHANGES WHILE A REFRESH IS PLANNING. The planner's answer for the old goal is held, the Commander
        types a new goal, the answer is released: no quest is created for the old goal, the ledger says the pass was
        overtaken, and the next refresh plans for the new goal. The same with a goal path in place, where the typed
        goal is changed a second time during the pass. */
'use strict';
const http = require('node:http');
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// the planner: every quest-master request is recorded, and answered by whatever `reply` is now (a string, or a function
// of the request returning a string or a promise of one: a promise is a HELD answer)
function startPlanner() {
  return new Promise(resolve => {
    const planner = { asked: [], reply: 'NONE' };
    const server = http.createServer((req, res) => {
      if (req.url.indexOf('/models') >= 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 32000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] }));
      }
      let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const text = t => {
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: t } }] }) + '\n\n');
          res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 } }) + '\n\n');
          res.write('data: [DONE]\n\n'); res.end();
        };
        if (body.indexOf('quest master') < 0) return text('ok, done.');
        let directive = '';
        try { directive = String((JSON.parse(body).messages || []).filter(m => m.role === 'user').map(m => m.content).pop() || ''); } catch (_) { directive = body; }
        planner.asked.push(directive);
        Promise.resolve(typeof planner.reply === 'function' ? planner.reply(directive) : planner.reply).then(text);
      });
    });
    server.listen(0, '127.0.0.1', () => { planner.server = server; planner.base = 'http://127.0.0.1:' + server.address().port + '/api/v1'; resolve(planner); });
  });
}
// the goal line the planner was shown: the Commander's own words, or the goal path's note (without its step count)
const goalShown = directive => {
  const lines = String(directive).split('\n');
  const at = lines.findIndex(l => /^(THE COMMANDER'S GOAL|ACTIVE GOAL|CURRENT NORTH STAR)/.test(l));
  return at < 0 ? '(no goal shown)' : lines[at].replace(/ \(.*$/, '') + ': ' + (lines[at + 1] || '').replace(/ \(\d+\/\d+ milestones done\)\..*$/, '');
};
const quest = (title, why, extra) => ['NORTH_STAR: ' + ((extra && extra.star) || title), 'QUEST: ' + title, 'DESC: Do the first concrete part of it.', 'REWARD: A real result toward the goal',
  'EXECUTION: commander', 'WHY_NOW: nothing has been done toward it yet', 'DOMAIN: building', 'CONTRACT: attest', 'WHY: ' + why].join('\n');

async function station(planner) {
  const f = SidecarFixture.create({ prefix: 'sk-qdirection-', env: {
    SKYNET_OPENROUTER_KEY: 'sk-or-v1-questdirection-fake', SKYNET_DEFAULT_MODEL: 'test/model', SKYNET_OPENROUTER_BASE: planner.base,
    SKYNET_THREAD_MINE: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_SCOUT: '0' } });
  await f.start();
  f.status = async () => (await f.request('/api/quests/refresh')).json();
  f.quests = async () => ((await (await f.request('/api/quests')).json()).quests || []);
  // the refresh is over and its ledger has a line stamped at or after `since`
  f.settled = async (since, label) => {
    let s = null;
    for (const until = Date.now() + 25000; Date.now() < until;) {
      s = await f.status();
      if (s && !s.inFlight && (s.ledger || []).some(e => e.at >= since)) return s;
      await sleep(150);
    }
    throw new Error('no refresh outcome for: ' + label + '\n' + JSON.stringify(s));
  };
  f.outcomes = (s, since) => (s.ledger || []).filter(e => e.at >= since).map(e => e.outcome + (e.title ? ' [' + e.title + ']' : '') + ': ' + e.reason);
  return f;
}

(async () => {
  const planner = await startPlanner();
  try {
    // 1. the typed goal is the only relevant evidence; the planner grounds its quest in it
    {
      const f = await station(planner);
      try {
        planner.reply = quest('Find the first kestrel nest box', 'nesting kestrels', { star: 'Track nesting kestrels' });
        let t0 = Date.now();
        const saved = await f.json('POST', '/api/quests/refresh/goal', { text: 'Track nesting kestrels' });
        A.eq([saved.status, saved.body && saved.body.started, saved.body && saved.body.northStar && saved.body.northStar.text], [200, true, 'Track nesting kestrels'], 'SAVE MY GOAL saves the goal and starts a refresh');
        let s = await f.settled(t0, 'the typed goal\'s first refresh');
        A.eq(planner.asked.map(goalShown), ['THE COMMANDER\'S GOAL: Track nesting kestrels'], 'the planner was shown the typed goal, once');
        A.eq(f.outcomes(s, t0).filter(o => /^(minted|rejected)/.test(o)).map(o => o.split(':')[0]), ['minted [Find the first kestrel nest box]'],
          'a quest grounded in the typed goal passes validation: ' + JSON.stringify(f.outcomes(s, t0)));
        A.eq((await f.quests()).map(q => q.status + ' ' + q.title), ['open Find the first kestrel nest box'], 'and it is in the quest ledger the quest log reads');
        // the invented-pitch guard still stands: a WHY that cites nothing the planner was shown is rejected
        planner.reply = quest('Buy a second telescope', 'astronomy improves patience', { star: 'Track nesting kestrels' });
        t0 = Date.now();
        A.eq((await f.json('POST', '/api/quests/refresh/run', {})).body.started, true, 'a manual refresh starts');
        s = await f.settled(t0, 'the ungrounded refresh');
        A.ok(f.outcomes(s, t0).some(o => /^rejected/.test(o)) && !(await f.quests()).some(q => /telescope/.test(q.title)), 'a quest that cites nothing shown is still rejected: ' + JSON.stringify(f.outcomes(s, t0)));
      } finally { await f.dispose(); }
    }
    // 2. CHANGE MY GOAL with a plan already there
    {
      const f = await station(planner);
      try {
        const recital = { id: 'g_recital', text: 'Prepare the spring recital', done: 0, total: 3, pct: 0, next: 'Book the hall', milestoneId: 'm1',
          milestones: [{ id: 'm1', text: 'Book the hall', status: 'open' }, { id: 'm2', text: 'Print the programme', status: 'open' }, { id: 'm3', text: 'Run the dress rehearsal', status: 'open' }] };
        A.eq(((await f.json('POST', '/api/goals', { goal: recital })).body.goal || {}).text, 'Prepare the spring recital', 'fixture: the goal path is mirrored as the page mirrors it');
        planner.asked.length = 0; planner.reply = 'NONE';
        let t0 = Date.now();
        await f.json('POST', '/api/quests/refresh/run', {});
        let s = await f.settled(t0, 'a refresh under the existing plan');
        A.eq([planner.asked.map(goalShown), s.northStar && s.northStar.text], [['ACTIVE GOAL: Current goal: Prepare the spring recital'], 'Prepare the spring recital'], 'fixture: the existing plan is what the station plans for');

        planner.asked.length = 0; planner.reply = quest('Open the clock case', 'your goal is to repair an antique clock', { star: 'Repair an antique clock' });
        t0 = Date.now();
        const saved = await f.json('POST', '/api/quests/refresh/goal', { text: 'Repair an antique clock' });
        A.eq([saved.body && saved.body.northStar && saved.body.northStar.text, saved.body && saved.body.started], ['Repair an antique clock', true], 'CHANGE MY GOAL reports the new goal saved and a refresh started');
        s = await f.settled(t0, 'the refresh the change started');
        A.eq(planner.asked.map(goalShown), ["THE COMMANDER'S GOAL: Repair an antique clock"], 'that refresh plans for the saved goal, not the old plan');
        A.ok(planner.asked.every(d => d.indexOf('spring recital') < 0), "and the old plan's goal is not shown to the planner at all");
        A.eq(s.northStar && s.northStar.text, 'Repair an antique clock', 'the status route still reports the saved goal after the planner answered');
        const clock = (await f.quests()).find(q => q.title === 'Open the clock case');
        A.eq(clock && [clock.status, clock.goalId, clock.milestoneId], ['open', null, null], "the new goal's quest is not filed under the old plan's step: " + JSON.stringify(f.outcomes(s, t0)));

        // the page pushes its unchanged path again (it does on every goal-store change), a later refresh runs, and the station restarts
        await f.json('POST', '/api/goals', { goal: Object.assign({}, recital, { done: 1, pct: 33, next: 'Print the programme', milestoneId: 'm2',
          milestones: recital.milestones.map((m, i) => i ? m : Object.assign({}, m, { status: 'done' })) }) });
        for (const when of ['a later refresh', 'a refresh after a restart']) {
          if (/restart/.test(when)) await f.restart();
          planner.asked.length = 0; planner.reply = 'NONE';
          t0 = Date.now();
          A.eq((await f.json('POST', '/api/quests/refresh/run', {})).body.started, true, when + ' starts');
          s = await f.settled(t0, when);
          A.eq([planner.asked.map(goalShown), s.northStar && s.northStar.text], [["THE COMMANDER'S GOAL: Repair an antique clock"], 'Repair an antique clock'], when + ' plans for the saved goal and the status route reports it');
        }
        A.eq(((await (await f.request('/api/quests/refresh')).json()).ledger || []).filter(e => e.outcome === 'advanced').length, 0, "nothing moved the old plan forward on the new goal's account");

        // a path the Commander focuses AFTER typing is their newer word: it leads again (a goal path is their own declaration)
        const garden = { id: 'g_garden', text: 'Open the community garden', done: 0, total: 2, pct: 0, next: 'Sign the lease', milestoneId: 'm1',
          milestones: [{ id: 'm1', text: 'Sign the lease', status: 'open' }, { id: 'm2', text: 'Build the beds', status: 'open' }] };
        await f.json('POST', '/api/goals', { goal: garden });
        planner.asked.length = 0; planner.reply = 'NONE';
        t0 = Date.now();
        await f.json('POST', '/api/quests/refresh/run', {});
        s = await f.settled(t0, 'a refresh under a newly focused path');
        A.eq([planner.asked.map(goalShown), s.northStar && s.northStar.text], [['ACTIVE GOAL: Current goal: Open the community garden'], 'Open the community garden'], 'a path focused afterwards leads the planning again');
      } finally { await f.dispose(); }
    }
    // 3. the goal changes while the planner is still answering for the old one
    for (const withPath of [false, true]) {
      const f = await station(planner);
      const tag = withPath ? 'typed over a goal path: ' : 'no goal path: ';
      try {
        if (withPath) await f.json('POST', '/api/goals', { goal: { id: 'g_recital', text: 'Prepare the spring recital', done: 0, total: 1, pct: 0, next: 'Book the hall', milestoneId: 'm1', milestones: [{ id: 'm1', text: 'Book the hall', status: 'open' }] } });
        planner.reply = 'NONE';
        let t0 = Date.now();
        await f.json('POST', '/api/quests/refresh/goal', { text: 'Track nesting kestrels' });
        await f.settled(t0, tag + 'the first goal\'s own refresh');
        // a refresh starts for the kestrel goal and the planner HOLDS its answer
        let release = null;
        const held = new Promise(resolve => { release = resolve; });
        planner.asked.length = 0;
        planner.reply = () => held.then(() => quest('Photograph the first kestrel nest', 'your goal is to track nesting kestrels', { star: 'Track nesting kestrels' }));
        t0 = Date.now();
        A.eq((await f.json('POST', '/api/quests/refresh/run', {})).body.started, true, tag + 'a refresh starts for the first goal');
        for (const until = Date.now() + 15000; Date.now() < until && !planner.asked.length;) await sleep(50);
        A.eq(planner.asked.map(goalShown), ['THE COMMANDER\'S GOAL: Track nesting kestrels'], tag + 'the planner is asked about the first goal and holds its answer');
        const changed = await f.json('POST', '/api/quests/refresh/goal', { text: 'Repair an antique clock' });
        A.eq([changed.body && changed.body.northStar && changed.body.northStar.text, changed.body && changed.body.started], ['Repair an antique clock', false], tag + 'the new goal is saved while that pass is still planning');
        planner.reply = quest('Open the clock case', 'your goal is to repair an antique clock', { star: 'Repair an antique clock' });   // what any LATER request gets
        release();
        let s = await f.settled(t0, tag + 'the overtaken refresh');
        A.eq((await f.quests()).filter(q => /kestrel/i.test(q.title)).map(q => q.title), [], tag + 'no quest is created for the goal that was replaced: ' + JSON.stringify(f.outcomes(s, t0)));
        A.ok(f.outcomes(s, t0).some(o => /^skipped: goal or next milestone changed during planning/.test(o)), tag + 'the ledger says the pass was overtaken by the new direction: ' + JSON.stringify(f.outcomes(s, t0)));
        A.eq([s.northStar && s.northStar.text, planner.asked.length], ['Repair an antique clock', 1], tag + 'the status route reports the new goal; the planner was asked once, for the old one');
        // the next refresh plans for the new goal
        planner.asked.length = 0;
        t0 = Date.now();
        await f.json('POST', '/api/quests/refresh/run', {});
        s = await f.settled(t0, tag + 'the next refresh');
        A.eq(planner.asked.map(goalShown), ['THE COMMANDER\'S GOAL: Repair an antique clock'], tag + 'the next refresh plans for the new goal');
        A.eq((await f.quests()).map(q => q.status + ' ' + q.title), ['open Open the clock case'], tag + 'and its quest is the only one');
      } finally { await f.dispose(); }
    }
  } finally { planner.server.close(); }
  A.report();
})().catch(e => { console.error(e); process.exit(1); });
