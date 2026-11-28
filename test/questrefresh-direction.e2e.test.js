/* node test/questrefresh-direction.e2e.test.js — WHICH GOAL A QUEST REFRESH PLANS FOR (release audit 2026-11-28).

   The goal the Commander TYPES in the quest log (SAVE MY GOAL / CHANGE MY GOAL) is the direction a refresh plans for.
   This boots the REAL sidecar on a local OpenRouter-shaped planner the test can hold and release, and drives the same
   routes the quest log calls. Zero network, zero real key. On test/http.list (child-process boots).

     1. THE TYPED GOAL IS EVIDENCE. With the typed goal as the only thing the station knows, a quest the planner
        grounds in that goal is minted (it used to fail the grounding check: the check did not read the goal the
        planner was shown). A quest that cites nothing the planner was shown is still rejected. */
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
// the goal line the planner was shown: the Commander's own words, or the goal path's note
const goalShown = directive => {
  const lines = String(directive).split('\n');
  const at = lines.findIndex(l => /^(THE COMMANDER'S GOAL|ACTIVE GOAL|CURRENT NORTH STAR)/.test(l));
  return at < 0 ? '(no goal shown)' : lines[at].replace(/ \(.*$/, '') + ': ' + (lines[at + 1] || '');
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
  } finally { planner.server.close(); }
  A.report();
})().catch(e => { console.error(e); process.exit(1); });
