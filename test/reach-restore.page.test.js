/* node test/reach-restore.page.test.js — THE PAGE TAKES A RESTORED REACH FROM THE STATION.

   The station restores the whole-computer reach of an agent it held at Full Access on TRUSTED PROJECT (sidecar/index.js
   restoreFullAccessReach, owner decision 2026-11-20; booted proof in test/reach-restore.http.test.js). The page's saved
   copy of that agent still says TRUSTED PROJECT. Its boot push is answered with profilesRestored, and the page must take
   it: the reach on the agent, the instructions that state the reach (approvalClause rides the composed prompt), its save,
   one plain line to the Commander, and a second push that carries what it now holds. It must not loop, and it must not
   touch an agent the station did not name.

   What this runs (no app, no sidecar): the SHIPPED page functions, lifted out of frontend/app/app.js by name and run in a
   vm as test/roster-push-base.test.js does, over a STUB station that answers the way sidecar/index.js handleRoster does
   for a pending restore. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.resolve(__dirname, '..', 'frontend', 'app', 'app.js'), 'utf8');
const slice = h => { const b = A.fnBody(app, h); A.ok(b.startsWith(h) && b.length > 50 && b.length < 12000, 'setup: lifted the shipped ' + h + ' (' + b.length + ' chars)'); return b; };
const APP_SRC = ['function executionProfileOf(a)', 'function settleRestoredProfiles(restored, rows)', 'function settleClampedProfiles(body, rows)', 'function settleRefusedRaise(ids, why)',
  'function pushRoster()', 'function rosterRefusalWords()'].map(slice).join('\n');
A.ok(/body\.profilesRestored && typeof body\.profilesRestored === 'object'\) settleRestoredProfiles\(body\.profilesRestored, rows\)/.test(APP_SRC), 'the shipped pushRoster hands a profilesRestored answer to settleRestoredProfiles');
const tick = () => new Promise(r => setTimeout(r, 25));

function page(answerExtra) {
  const crew = [
    { id: 'agent', name: 'NOVA', systemPrompt: 'composed:agent:ask:trusted-project', approvalMode: 'ask', executionProfile: 'trusted-project' },
    { id: 'a', name: 'ADA', systemPrompt: 'composed:a:full:trusted-project', approvalMode: 'full', executionProfile: 'trusted-project' },
    { id: 'b', name: 'BOB', systemPrompt: 'composed:b:ask:trusted-project', approvalMode: 'ask', executionProfile: 'trusted-project' }
  ];
  const posts = [], notes = [], chatSystems = [];
  const held = { a: 'this-computer' };   // the station restored ADA at boot and is waiting for the page to take it
  const respond = body => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body, clone() { return respond(body); } });
  async function stationFetch(url, init) {
    const body = JSON.parse(init.body);
    const restored = {};
    for (const row of body.agents) if (held[row.agentId] && row.approvalMode === 'full' && row.executionProfile === 'trusted-project' && !(body.raiseProfile || []).includes(row.agentId)) restored[row.agentId] = held[row.agentId];
    const answer = Object.assign({ ok: true, count: body.agents.length }, Object.keys(restored).length ? { profilesRestored: Object.assign({}, restored, answerExtra || {}) } : {});
    posts.push({ body, answer });
    return respond(answer);
  }
  const ctx = vm.createContext({
    console: { info() {}, warn() {}, log() {} }, JSON, Map, Set, Array, Promise, Date, String, Object, Error,
    fetch: stationFetch,
    CloudSave: { revision: () => 41, writerId: () => 'win-1', markDegraded() {} },
    Harness: { getProv: () => 'openrouter' },
    StationUI: { setRoster() {}, notify: (m, k, c, o) => notes.push({ m, k, o }) },
    Chat: { setSystem: s => chatSystems.push(s) },
    composeSystemPrompt: a => 'composed:' + a.id + ':' + a.approvalMode + ':' + a.executionProfile,
    liveAgents: () => crew, stationDefaultWire: () => ({ provider: 'openrouter' }), rosterRole: () => 'r', rosterTrack: () => '', effortSourceOf: () => ({}),
    agents: new Map(crew.map(a => [a.id, a])), agent: crew[1]   // ADA is the focused agent: her live COMMS session follows too
  });
  vm.runInContext('let lastRosterPush = Promise.resolve(); let rosterPushFailed = false; let rosterRefusal = null; let rosterAccepted = new Map();\n' +
    'const pendingRaise = new Set(); const pendingProfileRaise = new Set(); const NARROW_EXECUTION_PROFILES = ["station-gear", "safe-cell"];\n' +
    'const EXECUTION_PROFILE_IDS = ["station-gear", "safe-cell", "remote-ssh", "trusted-project", "this-computer"];\n' +
    'let saves = 0; function persist() { saves++; if (rosterPushFailed) pushRoster(); return true; }\n' + APP_SRC +
    '\nthis.api = { pushRoster, saves: () => saves };', ctx);
  const byId = id => crew.find(a => a.id === id);
  const rowOf = (post, id) => post.body.agents.find(r => r.agentId === id);
  return { api: ctx.api, posts, notes, chatSystems, byId, rowOf };
}

(async () => {
  // ---- 1. the boot push of a page that saved ADA on TRUSTED PROJECT before the restore ----
  {
    const p = page();
    A.eq(await p.api.pushRoster(), true, 'the page\'s boot push is accepted');
    await tick(); await tick();
    A.eq([p.rowOf(p.posts[0], 'a').executionProfile, p.posts[0].answer.profilesRestored], ['trusted-project', { a: 'this-computer' }], 'the boot push carried ADA on TRUSTED PROJECT, and the station answered that her reach was restored');
    A.eq([p.byId('a').executionProfile, p.byId('a').approvalMode], ['this-computer', 'full'], 'the page takes it: ADA is on THIS COMPUTER, still Full Access');
    A.eq(p.byId('a').systemPrompt, 'composed:a:full:this-computer', 'her instructions are recomposed, so they state the reach she now has');
    A.eq(p.chatSystems, ['composed:a:full:this-computer'], 'and her live COMMS session follows (she is the focused agent)');
    A.ok(p.api.saves() >= 1, 'the page saves what it took');
    A.eq(p.notes.length, 1, 'the Commander is told once');
    A.ok(p.notes.length === 1 && p.notes[0].k === 'info' && /^ADA reaches the whole computer again, as Full Access did before 0\.15\.3\. To keep it to its project folders, pick TRUSTED PROJECT in its dossier\.$/.test(p.notes[0].m),
      'in plain words, with the way back to the fence: ' + (p.notes[0] && p.notes[0].m));
    A.ok(p.notes[0] && p.notes[0].o && p.notes[0].o.kind === 'result' && /^reach-restored-/.test(p.notes[0].o.key || ''), 'and it is kept in the bell, not only a 4-second toast (audit 11-22)');
    A.eq(p.posts.length, 2, 'the page pushes once more by itself, and then stops (no loop)');
    A.eq([p.rowOf(p.posts[1], 'a').executionProfile, p.rowOf(p.posts[1], 'a').system, p.posts[1].answer.profilesRestored], ['this-computer', 'composed:a:full:this-computer', undefined],
      'that second push carries ADA on THIS COMPUTER with her recomposed instructions, and the station has nothing more to hand over');
    A.eq([p.posts[1].body.raiseProfile, p.posts[1].body.raise], [undefined, undefined], 'it asks the desk nothing: the page is taking the station\'s reach, not raising one');
    A.eq([p.byId('b').executionProfile, p.byId('b').systemPrompt, p.byId('agent').executionProfile], ['trusted-project', 'composed:b:ask:trusted-project', 'trusted-project'], 'BOB and NOVA, whom the station did not name, are untouched');
    // a later push changes nothing more
    await p.api.pushRoster(); await tick();
    A.eq([p.posts.length, p.notes.length], [3, 1], 'a later push is an ordinary push: no second line to the Commander');
  }
  // ---- 2. an answer naming an unknown agent or a reach the page does not know is ignored ----
  {
    const p = page({ ghost: 'this-computer', b: 'whole-galaxy' });
    await p.api.pushRoster(); await tick(); await tick();
    A.eq([p.byId('a').executionProfile, p.byId('b').executionProfile], ['this-computer', 'trusted-project'], 'ADA is taken; BOB, named with a reach the page does not know, keeps his');
    A.ok(p.notes.length === 1 && /^ADA reaches/.test(p.notes[0].m), 'only ADA is named to the Commander: ' + (p.notes[0] && p.notes[0].m));
  }
  // ---- 3. two agents restored at once: one line, both named ----
  {
    const p = page();
    p.byId('b').approvalMode = 'full';
    const extra = page({ b: 'this-computer' });
    extra.byId('b').approvalMode = 'full';
    await extra.api.pushRoster(); await tick(); await tick();
    A.ok(extra.notes.length === 1 && /^ADA, BOB reach the whole computer again, as Full Access did before 0\.15\.3\. To keep one to its project folders, pick TRUSTED PROJECT in its dossier\.$/.test(extra.notes[0].m),
      'two restored agents are named in one line: ' + (extra.notes[0] && extra.notes[0].m));
    A.eq([extra.byId('a').executionProfile, extra.byId('b').executionProfile], ['this-computer', 'this-computer'], 'and both are taken');
    void p;
  }
  A.report('reach-restore.page.test');
})().catch(e => { console.log('FAIL: unhandled ' + (e && e.stack || e)); process.exit(1); });
