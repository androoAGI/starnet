/* node test/declined-raise-keeps-others.test.js — DECLINING ONE DESK DIALOG NEVER TAKES FULL ACCESS FROM ANOTHER AGENT.

   Since 0.15.4 the station keeps a Full Access agent at Full Access through every change the StarNet window makes and
   ignores `keepFull`; a desk refusal of a roster push is only ever about the agents it names in `raise` or
   `raiseProfile`. The page still put every `keepFull` agent back to ask-first on that refusal, and its next save pushed
   that to the station (the 0.15.4 audit, S5):
     - declining "wider reach" for a Full Access agent took that agent's Full Access;
     - declining agent B's raise took agent A's Full Access too, when A's row had changed since the last accepted push.
   "Full Access is locked on once set" (owner decision 2026-11-19): only the agents the dialog asked about are put back.

   What this runs (no app, no sidecar): the SHIPPED page functions, lifted out of frontend/app/app.js by name and run in a
   vm exactly as test/roster-push-base.test.js does, over the SHIPPED desk-confirmation wrapper lifted from
   frontend/app/harness.js and a STUB station that answers as sidecar/index.js handleRoster does: a push naming a raise
   with no desk proof gets HTTP 403 X-StarNet-Code: desk_confirm_required; a proved replay and any push naming no raise
   get 200 { ok: true }. persist() is the one line of the real persist that matters here (a failed push is retried). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'app.js'), 'utf8');
const harness = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'harness.js'), 'utf8');
const slice = (src, h) => { const b = A.fnBody(src, h); A.ok(b.startsWith(h) && b.length > 50 && b.length < 12000, 'setup: lifted the shipped ' + h + ' (' + b.length + ' chars)'); return b; };
const APP_SRC = ['function executionProfileOf(a)', 'function settleRefusedRaise(ids, why)', 'function pushRoster()', 'function rosterRefusalWords()',
  'function setAgentApproval(agentId, mode, opts)', 'function setAgentExecutionProfile(agentId, profileId)'].map(h => slice(app, h)).join('\n');
const DESK_SRC = slice(harness, 'function deskConfirmation(o)');
A.ok(app.indexOf('if (rosterPushFailed) pushRoster();') > 0, 'setup: the shipped persist() retries a failed roster push on the next save');
A.ok(/settleRefusedRaise\(raise, rosterRefusalWords\(\)\)/.test(APP_SRC) && !/raise\.concat\(keepFull\)/.test(APP_SRC), 'the page settles a desk refusal over the agents the dialog asked about (raise), never over keepFull');

const tick = () => new Promise(r => setTimeout(r, 25));

/* one page session over one stub station. userSays: 'no' | 'yes' — the Commander's answer to every desk dialog. */
function page(userSays) {
  const crew = [
    { id: 'agent', name: 'NOVA', systemPrompt: 'lead', approvalMode: 'ask', executionProfile: 'trusted-project' },
    { id: 'a', name: 'ADA', systemPrompt: 'write the reports', approvalMode: 'full', executionProfile: 'trusted-project' },
    { id: 'b', name: 'BOB', systemPrompt: 'check the reports', approvalMode: 'ask', executionProfile: 'trusted-project' }
  ];
  const posts = [], notes = [], dialogs = [];
  const station = { down: false, held: {} };   // held: the approvalMode of each agent in the last push the station accepted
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
    for (const row of body.agents) station.held[row.agentId] = row.approvalMode;
    return respond(200, '', { ok: true, count: body.agents.length });
  }
  // the shipped desk wrapper: the shell's native dialog is `invoke`; it resolves on a yes and rejects on a no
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
  const rowOf = (post, id) => post.body.agents.find(r => r.agentId === id);
  return { api: ctx.api, crew, posts, notes, dialogs, station, byId, rowOf };
}
const show = {};

(async () => {
  // ---- 1. ADA's row was edited while the station did not answer; then the Commander tries to raise BOB and says NO at the desk ----
  for (const userSays of ['no', 'yes']) {
    const p = page(userSays);
    A.eq(await p.api.pushRoster(), true, '[' + userSays + '] setup: the page\'s first roster push is accepted (ADA on Full Access, BOB ask-first)');
    A.eq([p.station.held.a, p.station.held.b], ['full', 'ask'], '[' + userSays + '] setup: the station holds ADA full, BOB ask');
    // ADA's row now differs from the one the station last accepted, and no push has told the station yet
    // (the direct stand-in for "her row changed since the last accepted push", whatever changed it)
    p.byId('a').systemPrompt = 'write the reports, with a summary on top';
    const at = p.posts.length;
    p.api.setAgentApproval('b', 'full');                  // FULL ACCESS for BOB in his dossier
    await tick();
    const first = p.posts[at];
    A.eq([first.body.raise, first.body.keepFull, first.answer], [['b'], ['a'], '403 desk_confirm_required'],
      '[' + userSays + '] the push that raises BOB also carries ADA in keepFull, and the station asks the desk');
    A.eq(p.dialogs.length, 1, '[' + userSays + '] exactly one desk dialog was shown (for BOB)');
    if (userSays === 'no') {
      A.eq(p.byId('b').approvalMode, 'ask', 'declined: BOB stays ask-first (expected)');
      A.eq(p.byId('a').approvalMode, 'full', 'declined: ADA, who was on Full Access and was not the agent asked about, stays on Full Access on the page');
      A.eq(p.station.held.a, 'full', 'declined: the station holds ADA at Full Access');
      show.declineNote = p.notes[p.notes.length - 1];
      A.ok(/BOB/.test(String(show.declineNote)) && !/ADA/.test(String(show.declineNote)), 'declined: the page names only BOB as still asking first: ' + show.declineNote);
      const before = p.posts.length;
      p.api.persist();                                    // the next save of anything
      await tick();
      const next = p.posts[before];
      A.ok(!!next, 'declined: the next save pushes the roster again by itself (the failed push is retried)');
      if (next) {
        show.nextPost = { ada: p.rowOf(next, 'a').approvalMode, bob: p.rowOf(next, 'b').approvalMode, raise: next.body.raise || null, keepFull: next.body.keepFull || null, answer: next.answer };
        A.eq([p.rowOf(next, 'a').approvalMode, p.rowOf(next, 'b').approvalMode, next.body.raise, next.answer], ['full', 'ask', undefined, '200 ok'], 'declined: that next POST carries ADA at Full Access and BOB ask-first, names no raise, and is accepted');
      }
      A.eq([p.station.held.a, p.station.held.b], ['full', 'ask'], 'declined: the station still holds ADA at Full Access, and BOB ask-first');
    } else {
      A.eq([p.byId('a').approvalMode, p.byId('b').approvalMode], ['full', 'full'], 'confirmed (contrast): ADA stays on Full Access and BOB gets it');
      A.eq([p.station.held.a, p.station.held.b], ['full', 'full'], 'confirmed (contrast): the station holds both at Full Access');
    }
  }

  // ---- 1b. the same, reached the way a user can: ADA's instructions were edited while the station did not answer ----
  {
    const p = page('no');
    await p.api.pushRoster();
    p.station.down = true;                                // the station does not answer for a moment
    p.byId('a').systemPrompt = 'write the reports, with a summary on top';   // the Commander edits ADA's instructions
    A.eq(await p.api.pushRoster(), false, 'unreachable: the push of ADA\'s edited instructions got no answer');
    p.station.down = false;
    const at = p.posts.length;
    p.api.setAgentApproval('b', 'full');
    await tick(); await tick();
    const seq = p.posts.slice(at).map(x => ({ raise: x.body.raise || null, keepFull: x.body.keepFull || null, ada: p.rowOf(x, 'a').approvalMode, bob: p.rowOf(x, 'b').approvalMode, answer: x.answer }));
    show.unreachableSeq = seq; show.unreachableDialogs = p.dialogs.length;
    A.eq([p.byId('a').approvalMode, p.byId('b').approvalMode], ['full', 'ask'], 'unreachable: after the Commander declines BOB, ADA still reads Full Access on the page and BOB ask-first');
    A.eq([p.station.held.a, p.station.held.b], ['full', 'ask'], 'unreachable: the page\'s own retry leaves ADA at Full Access on the station');
    { const last = seq[seq.length - 1]; A.eq([last.raise, last.ada, last.bob, last.answer], [null, 'full', 'ask', '200 ok'], 'unreachable: the last POST carries ADA at Full Access, names no raise, and is accepted'); }
  }

  // ---- 2. contrast: ADA's row is exactly as last accepted; the Commander declines BOB's raise ----
  {
    const p = page('no');
    await p.api.pushRoster();
    const at = p.posts.length;
    p.api.setAgentApproval('b', 'full');
    await tick();
    A.eq([p.posts[at].body.raise, p.posts[at].body.keepFull], [['b'], undefined], 'unchanged ADA: the raise push carries no keepFull');
    A.eq([p.byId('a').approvalMode, p.byId('b').approvalMode], ['full', 'ask'], 'unchanged ADA: declining BOB\'s raise leaves ADA on Full Access (only BOB is put back)');
    p.api.persist(); await tick();
    A.eq(p.station.held.a, 'full', 'unchanged ADA: the retried push keeps her at Full Access on the station');
    show.unchanged = { ada: p.byId('a').approvalMode, bob: p.byId('b').approvalMode };
  }

  // ---- 3. the same code path with no second agent: declining a WIDER PROFILE for ADA costs ADA her Full Access ----
  for (const userSays of ['no', 'yes']) {
    const p = page(userSays);
    await p.api.pushRoster();
    const at = p.posts.length;
    const done = await p.api.setAgentExecutionProfile('a', 'this-computer');   // the dossier's profile picker
    await tick();
    const first = p.posts[at];
    A.eq([first.body.raiseProfile, first.body.raise, first.body.keepFull, first.answer], [['a'], undefined, ['a'], '403 desk_confirm_required'],
      '[' + userSays + '] widening ADA\'s profile asks the desk, and the same push carries ADA in keepFull (her row changed)');
    if (userSays === 'no') {
      A.eq(done, false, 'declined: the profile change is not made');
      A.eq(p.byId('a').executionProfile, 'trusted-project', 'declined: ADA keeps her old profile (expected)');
      A.eq(p.byId('a').approvalMode, 'full', 'declined: ADA keeps Full Access: the dialog was about her reach');
      await tick();
      show.profile = { ada: p.byId('a').approvalMode, profile: p.byId('a').executionProfile, stationHoldsAda: p.station.held.a, posts: p.posts.slice(at).map(x => x.answer) };
      A.eq(p.station.held.a, 'full', 'declined: after the page\'s own follow-up save the station still holds ADA at Full Access');
    } else {
      A.eq([done, p.byId('a').approvalMode, p.byId('a').executionProfile, p.station.held.a], [true, 'full', 'this-computer', 'full'], 'confirmed (contrast): ADA gets the wider profile and keeps Full Access');
    }
  }

  // ---- 4. "no push accepted yet in this page session": does a declined raise lower every Full Access agent? ----
  {
    const p = page('no');
    const at = p.posts.length;
    p.api.setAgentApproval('b', 'full');                  // the very first push of the session is BOB's raise
    await tick();
    const first = p.posts[at];
    show.firstPush = { raise: first.body.raise || null, keepFull: first.body.keepFull || null, answer: first.answer, dialogs: p.dialogs.length, ada: p.byId('a').approvalMode };
    A.eq([first.body.raise, first.body.keepFull], [undefined, ['a', 'b']], 'first push of a session: BOB is NOT named as a raise (the page has no accepted row to compare with); both ride in keepFull');
    A.eq([p.dialogs.length, p.byId('a').approvalMode], [0, 'full'], 'first push of a session: no desk dialog is shown by this page code, and ADA stays on Full Access');
  }

  console.log('OBSERVED 1 declined, page note:     ' + show.declineNote);
  console.log('OBSERVED 1 declined, next POST:     ' + JSON.stringify(show.nextPost));
  console.log('OBSERVED 1b station unreachable first, dialogs shown: ' + show.unreachableDialogs);
  for (const s of (show.unreachableSeq || [])) console.log('OBSERVED 1b   POST ' + JSON.stringify(s));
  console.log('OBSERVED 2 ADA unchanged, declined: ' + JSON.stringify(show.unchanged));
  console.log('OBSERVED 3 profile declined:        ' + JSON.stringify(show.profile));
  console.log('OBSERVED 4 first push of a session: ' + JSON.stringify(show.firstPush));
  A.report('declined-raise-keeps-others.test');
})().catch(e => { console.log('FAIL: unhandled ' + (e && e.stack || e)); process.exit(1); });
