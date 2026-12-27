/* node test/fullpower-reach.page.test.js — THE WINDOW'S FULL POWER PICKS TAKE THE WHOLE COMPUTER WITH THEM.

   The dossier's approval pick (setAgentApproval) and /yolo (applyAgentConfig) set an agent's asking only. On an agent whose
   reach is TRUSTED PROJECT, which is every new agent's, Full Power then stayed inside its project folders: the agent went
   on asking for every path outside them (a user, 2026-11-23: "setting them all back to full access just hasn't worked").
   Turning Full Power ON now moves a TRUSTED PROJECT reach to THIS COMPUTER in the same roster push, so the desk is asked
   once for both; a raise the station does not record gives the reach back.

   What this runs (no app, no sidecar): the SHIPPED page functions lifted out of frontend/app/app.js by name, over the
   SHIPPED desk-confirmation wrapper from frontend/app/harness.js and a STUB station that answers as sidecar/index.js
   handleRoster does for these pushes (test/declined-raise-keeps-others.test.js uses the same arrangement; the station's own
   side is proved on a booted sidecar by test/fullpower-reach.http.test.js). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'app.js'), 'utf8');
const harness = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'harness.js'), 'utf8');
const chat = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'chat.js'), 'utf8');
const ui = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'stationui.js'), 'utf8');
const slice = (src, h) => { const b = A.fnBody(src, h); A.ok(b.startsWith(h) && b.length > 50 && b.length < 12000, 'setup: lifted the shipped ' + h + ' (' + b.length + ' chars)'); return b; };
const APP_SRC = ['function executionProfileOf(a)', 'function settleRefusedRaise(ids, why)', 'function pushRoster()', 'function rosterRefusalWords()',
  'function setAgentApproval(agentId, mode, opts)', 'function setAgentExecutionProfile(agentId, profileId)'].map(h => slice(app, h)).join('\n');
const DESK_SRC = slice(harness, 'function deskConfirmation(o)');
const tick = () => new Promise(r => setTimeout(r, 25));

/* one page session over one stub station. userSays: 'no' | 'yes', the Commander's answer to every desk dialog. */
function page(userSays) {
  const crew = [
    { id: 'agent', name: 'NOVA', systemPrompt: 'lead', approvalMode: 'ask', executionProfile: 'trusted-project' },
    { id: 'b', name: 'BOB', systemPrompt: 'check the reports', approvalMode: 'ask', executionProfile: 'trusted-project' },
    { id: 'g', name: 'GEAR', systemPrompt: 'run the gear', approvalMode: 'ask', executionProfile: 'station-gear' },
    { id: 'k', name: 'KEPT', systemPrompt: 'stay in the folders', approvalMode: 'full', executionProfile: 'trusted-project' }
  ];
  const posts = [], notes = [], dialogs = [];
  const station = { down: false, held: {} };   // held: [approvalMode, executionProfile] of each agent in the last push the station accepted
  const respond = (status, code, body) => ({ ok: status >= 200 && status < 300, status,
    headers: { get: name => (String(name).toLowerCase() === 'x-starnet-code' ? (code || null) : null) },
    json: async () => body, clone() { return respond(status, code, body); } });
  async function stationFetch(url, init) {
    const body = JSON.parse(init.body);
    const proof = !!(init.headers && init.headers['X-StarNet-Desk-Proof']);
    const asks = (Array.isArray(body.raise) && body.raise.length) || (Array.isArray(body.raiseProfile) && body.raiseProfile.length);
    const post = { body, proof, answer: '' };
    posts.push(post);
    if (station.down) { post.answer = 'unreachable'; throw new Error('Failed to fetch'); }
    if (asks && !proof) {
      post.answer = '403 desk_confirm_required';
      return respond(403, 'desk_confirm_required', { error: 'confirm at the desk', code: 'desk_confirm_required',
        deskConfirm: { id: 'challenge-' + posts.length, mode: 'desktop', title: 'StarNet', summary: 'Give FULL ACCESS?', verb: 'Confirm' } });
    }
    post.answer = '200 ok';
    for (const row of body.agents) station.held[row.agentId] = [row.approvalMode, row.executionProfile];
    return respond(200, '', { ok: true, count: body.agents.length });
  }
  const desk = new Function('return (' + DESK_SRC + ')')()({ desktop: true, now: () => 0,
    invoke: (cmd, args) => { dialogs.push(args); return userSays === 'yes' ? Promise.resolve() : Promise.reject(new Error('declined')); } });
  const hardenedFetch = (url, init) => stationFetch(url, init).then(res =>
    desk.settle(res, id => stationFetch(url, Object.assign({}, init, { headers: Object.assign({}, init.headers, { 'X-StarNet-Desk-Proof': id }) }))));
  const ctx = vm.createContext({
    console: { info() {}, warn() {}, log() {} }, JSON, Map, Set, Array, Promise, Date, String, Object, Error,
    fetch: hardenedFetch,
    CloudSave: { revision: () => 41, writerId: () => 'win-1', markDegraded() {} },
    Harness: { getProv: () => 'openrouter' },
    StationUI: { setRoster() {}, notify: (m, k) => notes.push(m) },
    liveAgents: () => crew, stationDefaultWire: () => ({ provider: 'openrouter' }), rosterRole: () => 'r', rosterTrack: () => '', effortSourceOf: () => ({}),
    agents: new Map(crew.map(a => [a.id, a])), agent: crew[0]
  });
  vm.runInContext('let lastRosterPush = Promise.resolve(); let rosterPushFailed = false; let rosterRefusal = null; let rosterAccepted = new Map();\n' +
    'const pendingRaise = new Set(); const pendingProfileRaise = new Set(); const NARROW_EXECUTION_PROFILES = ["station-gear", "safe-cell"];\n' +
    'const EXECUTION_PROFILE_IDS = ["station-gear", "safe-cell", "remote-ssh", "trusted-project", "this-computer"];\n' +
    'let saves = 0; function persist() { saves++; if (rosterPushFailed) pushRoster(); return true; }\n' + APP_SRC +
    '\nthis.api = { pushRoster, setAgentApproval, setAgentExecutionProfile, persist, saves: () => saves };', ctx);
  const byId = id => crew.find(a => a.id === id);
  const have = id => [byId(id).approvalMode, byId(id).executionProfile];
  const rowOf = (post, id) => { const r = post.body.agents.find(x => x.agentId === id); return [r.approvalMode, r.executionProfile]; };
  return { api: ctx.api, crew, posts, notes, dialogs, station, byId, have, rowOf };
}

(async () => {
  // ---- 1. the dossier's FULL POWER pick for an agent on the default reach: one push, one dialog, both carried ----
  {
    const p = page('yes');
    A.eq(await p.api.pushRoster(), true, 'setup: the page\'s first roster push is accepted');
    const at = p.posts.length;
    p.api.setAgentApproval('b', 'full');
    A.eq(p.have('b'), ['full', 'this-computer'], 'picking FULL POWER for BOB (TRUSTED PROJECT) moves his reach to THIS COMPUTER at once');
    await tick();
    const first = p.posts[at];
    A.eq([first.body.raise, p.rowOf(first, 'b'), first.answer], [['b'], ['full', 'this-computer'], '403 desk_confirm_required'], 'the push names BOB\'s raise and carries Full Access and THIS COMPUTER together: the station asks the desk');
    A.eq(p.dialogs.length, 1, 'exactly one desk dialog was shown for both');
    A.eq([p.have('b'), p.station.held.b], [['full', 'this-computer'], ['full', 'this-computer']], 'confirmed: the page and the station hold BOB at Full Access on THIS COMPUTER');
    A.eq(p.posts.length, at + 2, 'and nothing more was pushed (the ask and its confirmed replay)');
    console.log('OBSERVED 1 confirmed: page ' + JSON.stringify(p.have('b')) + ' station ' + JSON.stringify(p.station.held.b) + ' dialogs ' + p.dialogs.length);
  }

  // ---- 2. declined at the desk: the asking AND the reach go back ----
  {
    const p = page('no');
    await p.api.pushRoster();
    p.api.setAgentApproval('b', 'full');
    await tick();
    A.eq(p.have('b'), ['ask', 'trusted-project'], 'declined: BOB asks first again and is back on TRUSTED PROJECT (the reach the pick carried went back with it)');
    A.eq(p.station.held.b, ['ask', 'trusted-project'], 'declined: the station still holds BOB as it did');
    const before = p.posts.length;
    p.api.persist(); await tick();
    const next = p.posts[before];
    A.ok(!!next, 'declined: the next save pushes the roster again by itself');
    if (next) A.eq([p.rowOf(next, 'b'), next.body.raise, next.body.raiseProfile, next.answer], [['ask', 'trusted-project'], undefined, undefined, '200 ok'], 'declined: that push carries BOB ask-first on TRUSTED PROJECT, asks for nothing, and is accepted');
    console.log('OBSERVED 2 declined:  page ' + JSON.stringify(p.have('b')) + ' station ' + JSON.stringify(p.station.held.b) + ' note: ' + p.notes[p.notes.length - 1]);
  }

  // ---- 3. the station does not answer: the page puts both back and says so ----
  {
    const p = page('yes');
    await p.api.pushRoster();
    p.station.down = true;
    p.api.setAgentApproval('b', 'full');
    await tick();
    A.eq(p.have('b'), ['ask', 'trusted-project'], 'unreachable: BOB is shown as the station still enforces him, ask first on TRUSTED PROJECT');
    A.ok(/did not record that change/.test(String(p.notes[p.notes.length - 1])), 'unreachable: the page says the station did not record it: ' + p.notes[p.notes.length - 1]);
  }

  // ---- 4. only the fence moves, and only when Full Power is turned ON ----
  {
    const p = page('yes');
    await p.api.pushRoster();
    p.api.setAgentApproval('g', 'full'); await tick();
    A.eq([p.have('g'), p.station.held.g], [['full', 'station-gear'], ['full', 'station-gear']], 'an agent the Commander put on STATION GEAR keeps that reach under Full Power');
    const at = p.posts.length;
    p.api.setAgentApproval('k', 'full'); await tick();
    A.eq(p.have('k'), ['full', 'trusted-project'], 'an agent that already has Full Power and is kept to TRUSTED PROJECT is not moved by the same pick again');
    A.eq(p.dialogs.length, 1, 'and no dialog was shown for it (one so far, GEAR\'s)');
    void at;
    // the fence is a choice still: TRUSTED PROJECT picked afterwards is pushed as the reach picker's own ask
    p.api.setAgentApproval('b', 'full'); await tick();
    const done = await p.api.setAgentExecutionProfile('b', 'trusted-project');
    await tick();
    A.eq([done, p.have('b'), p.station.held.b], [true, ['full', 'trusted-project'], ['full', 'trusted-project']], 'TRUSTED PROJECT picked for BOB after Full Power keeps him Full Power, inside his project folders');
    p.api.setAgentApproval('b', 'ask'); await tick();
    A.eq(p.have('b'), ['ask', 'trusted-project'], 'turning Full Power off moves no reach');
    for (const id of ['safe-cell', 'station-gear']) {
      const at = p.posts.length;
      await p.api.setAgentExecutionProfile('k', id);
      A.eq(p.posts[at].body.raiseProfile, ['k'], 'the page names a deliberate Full ' + id + ' change for station review');
    }
  }

  // ---- 5. /yolo goes through applyAgentConfig: the same rule, written where the patch is read ----
  {
    const block = /if \(typeof patch\.approvalMode === 'string'\) \{[\s\S]*?\n      \}/.exec(app);
    A.ok(!!block && block[0].length < 900, 'setup: lifted the shipped approvalMode patch of applyAgentConfig');
    const apply = new Function('patch', 'a', block ? block[0] : '');
    const run = (a, patch) => { apply(patch, a); return [a.approvalMode, a.executionProfile]; };
    A.eq(run({ approvalMode: 'ask', executionProfile: 'trusted-project' }, { approvalMode: 'full' }), ['full', 'this-computer'], '/yolo on an agent on TRUSTED PROJECT takes the whole computer');
    A.eq(run({ approvalMode: 'ask', executionProfile: 'safe-cell' }, { approvalMode: 'full' }), ['full', 'safe-cell'], '/yolo never moves an agent off SAFE CELL');
    A.eq(run({ approvalMode: 'ask', executionProfile: 'remote-ssh' }, { approvalMode: 'full' }), ['full', 'remote-ssh'], '/yolo never moves an agent off REMOTE SSH');
    A.eq(run({ approvalMode: 'full', executionProfile: 'trusted-project' }, { approvalMode: 'full' }), ['full', 'trusted-project'], '/yolo on an agent that already has Full Power moves nothing');
    A.eq(run({ approvalMode: 'full', executionProfile: 'this-computer' }, { approvalMode: 'ask' }), ['ask', 'this-computer'], '/yolo off moves no reach');
    A.ok(/Its reach is now THIS COMPUTER \(the whole computer\)/.test(A.fnBody(chat, 'function yoloCommand(args)')), 'the /yolo line says the reach moved');
  }

  // ---- 6. the dossier says what the pick will do before it is pressed ----
  {
    const card = A.fnBody(ui, 'function approvalCard(a)');
    A.ok(/const fenced = reachFencedId\(executionProfileId\(a\)\) && full;/.test(card), 'the fence wording is for an agent that HAS Full Power and is kept to its folders');
    const render = vm.runInNewContext('(' + card + ')', {
      esc: String, executionProfileId: a => a.executionProfile, reachFencedId: id => id === 'trusted-project'
    });
    const before = render({ approvalMode: 'ask', executionProfile: 'trusted-project' });
    const after = render({ approvalMode: 'full', executionProfile: 'trusted-project' });
    A.ok(before.includes('Full Access can use files, commands and screen control on this computer without routine approval.') &&
      before.includes('This changes Trusted Project to This Computer.'), 'the card explains the reach change before Full Access is picked');
    A.ok(after.includes('Full Access skips routine approvals inside approved project folders.') &&
      !after.includes('changes Trusted Project'), 'a full agent kept to approved folders retains the fence wording');
  }
  A.report('fullpower-reach.page.test');
})().catch(e => { console.log('FAIL: unhandled ' + (e && e.stack || e)); process.exit(1); });
