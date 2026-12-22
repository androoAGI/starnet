/* node test/access-rename.page.test.js — A RENAME IS NEVER "UNVERIFIED".

   Permissions checks that the station's answer is about the crew on screen, by name. A rename (a delete, a recruit) redraws
   the pane first and tells the station right after, so the answer on its way still carried the old crew: Crew Access said
   UNVERIFIED and stayed that way until CHECK AGAIN, and the renamed agent's dossier said UNAVAILABLE (0.17 review C3).
   An answer that a crew change overtook is asked for again.

   What this runs: the shipped window code, Settings > Permissions and the dossier included, over a stub station
   (test/helpers/access-page.js). */
'use strict';
const A = require('./_assert.js');
const { accessPage } = require('./helpers/access-page.js');

const CREW = () => [
  { id: 'agent', name: 'NOVA', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'b', name: 'BOB', approvalMode: 'ask', executionProfile: 'trusted-project' }];
const LEVEL = 'LET IT WORK', CHECKING = 'CHECKING…', UNVERIFIED = 'UNVERIFIED';
const reads = w => w.posts.filter(p => p.path === '/api/execution-profiles').length;
const isPush = (method, path) => method === 'POST' && path === '/api/roster';
const isRead = (method, path) => method === 'GET' && path === '/api/execution-profiles';

(async () => {
  // ---- 1. Permissions open, an agent is renamed ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    const pane = w.permissions();
    A.eq(pane.word, CHECKING, 'the pane says it is checking');
    await w.settle();
    A.eq(pane.word, LEVEL, 'setup: and then the real level');
    A.eq(w.app.setAgentName('b', 'ranger'), true, 'BOB becomes RANGER');
    await w.settle();
    A.eq([pane.word, w.held('b').name], [LEVEL, 'RANGER'], 'the pane settles on the real level, with the new name on the station');
  }

  // ---- 2. the station is slow to take the new name: checking until it has it, then the level ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    const pane = w.permissions(), card = w.dossier('b'); await w.settle();
    let take;
    w.station.before = (method, path) => (isPush(method, path) ? new Promise(r => { take = () => r(null); }) : null);
    w.app.setAgentName('b', 'ranger');
    await w.settle();
    A.eq([pane.word, card.word], [CHECKING, CHECKING], 'nothing is claimed while the new name is on its way, in Permissions or in the dossier');
    w.station.before = null; take();
    await w.settle();
    A.eq([pane.word, card.word], [LEVEL, LEVEL], 'and the level is shown once the station has it');
  }

  // ---- 3. a read already on its way when the name changes ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    let answer;
    w.station.after = (method, path) => (isRead(method, path) && !answer ? new Promise(r => { answer = r; }) : null);
    const pane = w.permissions(); await w.settle();
    A.eq([pane.word, typeof answer], [CHECKING, 'function'], 'setup: the first answer is still travelling');
    w.live.get('b').name = 'RANGER'; w.app.pushRoster();   // a name that reaches the pane by no redraw of its own
    await w.settle(); answer();
    await w.settle();
    A.eq(pane.word, LEVEL, 'the overtaken answer is asked for again, not believed and not called unverified');
  }

  // ---- 4. the station misses the new name, and takes it with the next save ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    const pane = w.permissions(), card = w.dossier('b'); await w.settle();
    w.station.before = (method, path) => { if (isPush(method, path)) throw new TypeError('fetch failed'); return null; };
    w.app.setAgentName('b', 'ranger');
    await w.settle();
    A.ok(pane.word !== LEVEL, 'setup: a station that did not take the name is not called verified (' + pane.word + ')');
    w.station.before = null;
    w.app.persist();
    await w.settle();
    A.eq([pane.word, card.word], [LEVEL, LEVEL], 'once a later save delivers it, Permissions and the dossier check again by themselves');
  }

  // ---- 5. an agent leaves, an agent joins ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    const pane = w.permissions(); await w.settle();
    w.live.delete('b'); w.redrawCrew(); w.app.pushRoster();   // app.js deleteAgent: the redraw first, then the push
    await w.settle();
    A.eq([pane.word, w.station.roster.size], [LEVEL, 1], 'a deleted agent leaves the level standing');
    w.live.set('n', { id: 'n', name: 'NEWT', approvalMode: 'ask', executionProfile: 'trusted-project', docs: { identity: 'You are NEWT.' }, systemPrompt: '' });
    w.redrawCrew(); w.app.pushRoster();                       // app.js summonAgent, the same order
    await w.settle();
    A.eq([pane.word, w.station.roster.size], [LEVEL, 2], 'and so does a new one');
  }

  // ---- 6. the renamed agent's own dossier ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    const card = w.dossier('b');
    A.eq(card.word, CHECKING, 'the dossier says it is checking');
    await w.settle();
    A.eq(card.word, LEVEL, 'setup: and then the real level');
    w.app.setAgentName('b', 'ranger');
    await w.settle();
    A.eq(card.word, LEVEL, 'renamed: it settles on the real level');
    A.ok(/perk-grid/.test(card.abilities) && !/could not be checked/.test(card.abilities), 'and lists its abilities');
  }

  // ---- 7. renamed in another window: this one cannot vouch for the crew, says so, and does not keep asking ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    w.held('b').name = 'SOMEONE ELSE';
    const before = reads(w), pane = w.permissions();
    await w.settle();
    A.eq([pane.word, reads(w) - before], [UNVERIFIED, 1], 'a crew this window does not know is not called verified, after one question');
  }
  A.report('access-rename.page.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
