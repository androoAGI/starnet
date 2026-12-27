/* node test/routine-access.test.js — ONE RULE FOR THE ACCESS A SCHEDULE'S RUN GETS (0.17 review C5, C6).

   The run dropped a schedule's saved access when its model, endpoint, agent instructions or skills had moved since the desk's yes. The card
   compared the model alone, and knew nothing of Full Access: it showed access a run went without, and "access paused" on runs that had
   everything. ALLOW IMAGES, asked about images alone, renewed the yes for the terminal and the accounts too.

     1. the rule (sidecar/routine-access.js): what a run gets, what it goes without, and why;
     2. images' own yes: when ALLOW IMAGES gets one, and that the record, the seal and a full yes treat it as what it is;
     3. the list and the edit route ask the rule with the agent's real power (sidecar/authorize.js), for every kind of agent;
     4. asking counts nothing: a list that refreshes all day does not keep a skill looking used;
     5. asking is cheap: the list reads a skill's files again only when something about them changed (30 schedules with three skills each
        took it 4 seconds; keeping the digests by file date and size, 30 ms). A run, a yes and an edit always read the files;
     6. asking opens no account: no sign-in is refreshed, no request leaves and no program starts, whatever the schedules run on.
   On a real station, card beside run: test/routine-access.http.test.js. */
'use strict';
const A = require('./_assert.js');
const S = require('./helpers/source.js');
const R = require('../sidecar/routine-access.js');
const G = require('../sidecar/granted-context.js');
const Authorize = require('../sidecar/authorize.js');
const executionProfiles = require('../sidecar/execution-profiles.js');
const cronStore = require('../sidecar/cron-store.js');
const { makeRunAuthority, normalizeUnattendedGrants } = require('../sidecar/inputpolicy.js');
const { makeSkillStore } = require('../sidecar/skillstore.js');
const { makePackageStore } = require('../sidecar/skills/package.js');
const { makeCredentialStore } = require('../sidecar/credential-store.js');
const Registry = require('../sidecar/providers/registry.js');
const { chatModelId } = require('../sidecar/providers/provider.js');
const { SECRET_SHAPES } = require('../sidecar/secret-values.js');
const fs = require('fs'), os = require('os'), path = require('path');

// a drive: model+provider, endpoint ('-' when the station could not know it), instructions+skills
const drive = (m, e, i) => 'd1:' + m.repeat(32) + ':' + (e === '-' ? '-' : e.repeat(32)) + (i ? ':' + i.repeat(32) : '');
const YES = drive('a', 'b', 'c');
const ALL = ['workbench', 'connectors', 'studio'];

// ---------- 1. the rule ----------
A.eq(R.movedFrom(YES, YES), null, 'nothing moved');
for (const [now, kind, why, label] of [
  [drive('d', 'b', 'c'), 'model', /^it would run on new\/model \(openrouter\), not the model its grants were given for$/, 'another model or provider'],
  [drive('a', 'd', 'c'), 'provider', /endpoint its provider calls changed/, 'another endpoint'],
  [drive('a', 'b', 'd'), 'instructions', /instructions or the skills it loads changed/, 'other instructions or skills'],
  [null, 'unread', /could not be read for this run/, 'instructions that cannot be read'],
  ['no model', 'model', /not the model its grants were given for/, 'no model at all']]) {
  const moved = R.movedFrom(YES, now, 'new/model', 'openrouter');
  A.ok(moved && moved.kind === kind && why.test(moved.why), label + ': ' + JSON.stringify(moved));
}
A.eq([R.movedFrom(drive('a', '-', 'c'), YES), R.movedFrom(YES, drive('a', '-', 'c'))], [null, null], 'an endpoint the station could not know binds nothing');
A.eq([undefined, null, '', 'x', 'd1:' + 'a'.repeat(31) + ':-'].map(s => (R.movedFrom(s, YES) || {}).kind), Array(5).fill('unconfirmed'), 'no yes on record, or not one');
A.eq((R.movedFrom(drive('a', 'b', ''), YES) || {}).kind, 'instructions', 'a yes from before instructions were bound does not cover them');

const of = o => { const a = R.accessOf(Object.assign({ grants: ALL, stamp: YES, now: YES }, o)); return [a.active, a.missing, a.kind]; };
A.eq(of({}), [ALL, [], ''], 'as confirmed: all of it');
A.eq(of({ now: drive('a', 'b', 'd') }), [[], ALL, 'instructions'], 'moved: none of it');
A.eq(of({ now: drive('a', 'b', 'd'), covered: () => true }), [[], [], ''], 'moved, but its agent has Full Access: the run goes without nothing');
A.eq(of({ now: drive('a', 'b', 'd'), covered: g => g === R.IMAGES }), [[], ['workbench', 'connectors'], 'instructions'], 'moved, and its agent can only do images on its own');
A.eq(of({ now: drive('a', 'b', 'd'), imagesStamp: drive('a', 'b', 'd') }), [['studio'], ['workbench', 'connectors'], 'instructions'], 'images on a yes of their own stay; that yes covers nothing else');
A.eq(of({ now: YES, imagesStamp: drive('a', 'b', 'd') }), [['workbench', 'connectors'], ['studio'], 'instructions'], 'and is judged on its own');
A.eq(of({ held: 'StarNet cannot save permission changes right now.' }), [[], ALL, 'held'], 'permissions that cannot be checked: none of it');
A.eq(of({ now: null, stamp: null, scriptOnly: true }), [ALL, [], ''], 'a script-only schedule calls no model, so it has no drive that could move');
A.eq(of({ grants: [] }), [[], [], ''], 'nothing saved, nothing missing');

A.eq(R.notice(R.accessOf({ grants: ALL, stamp: YES, now: drive('a', 'b', 'd') })),
  'this schedule ran without its unattended grants: its agent\'s instructions or the skills it loads changed since its grants were given. Press REVIEW ACCESS on it in SCHEDULES (StarNet asks you to confirm)', 'a run without all of it says why and which button');
A.ok(/unattended grants \(the terminal and your connected accounts\): /.test(R.notice(R.accessOf({ grants: ALL, stamp: YES, now: drive('a', 'b', 'd'), imagesStamp: drive('a', 'b', 'd') }))), 'a run without part of it names that part');

// ---------- 2. images' own yes ----------
A.eq([[['studio'], ['workbench'], ['workbench']], [['studio'], ['workbench', 'studio'], ['workbench', 'studio']], [['studio'], ['workbench'], []], [['studio'], [], []],
  [['studio'], ['studio'], ['studio']], [['connectors', 'studio'], ['workbench'], ['workbench']], [['connectors'], ['workbench'], ['workbench']], [[], ['workbench'], ['workbench']]].map(x => R.imagesAlone(...x)),
  [true, true, false, false, false, false, false, false], 'only when images are all that is asked for and other access is withheld');
{
  const spec = { id: 'j', name: 'n', prompt: 'p', schedule: { kind: 'interval', everyMs: 3600000, display: 'every 1h' }, agentId: 'agent', unattendedGrants: ['workbench'], grantDrive: YES, imagesDrive: YES };
  const read = jobs => { const j = cronStore.getJob(jobs, 'j'); return [j.grantDrive, j.imagesDrive]; };
  let jobs = [cronStore.makeJob(spec, { id: 'j', now: 1 })];
  A.eq(read(jobs), [YES, undefined], 'a new schedule has one yes');
  const other = drive('a', 'b', 'd');
  A.eq(read(cronStore.updateJob(jobs, 'j', { imagesDrive: other, name: 'x' }, { now: 2 })), [YES, undefined], 'an edit cannot write images\' own');
  A.eq(read(cronStore.updateJob(jobs, 'j', {}, { now: 2, imagesDrive: 'whatever' })), [YES, undefined], 'nor the station a malformed one');
  jobs = cronStore.updateJob(jobs, 'j', { unattendedGrants: ['workbench', 'studio'] }, { now: 2, imagesDrive: other });
  A.eq(read(jobs), [YES, other], 'the desk\'s yes for images alone is kept beside the first one, which stays as it was');
  A.eq(read(cronStore.updateJob(jobs, 'j', { name: 'renamed' }, { now: 3 })), [YES, other], 'an ordinary edit keeps both');
  A.eq(read(cronStore.updateJob(jobs, 'j', {}, { now: 3, grantDrive: other })), [other, undefined], 'a yes for everything covers images too, and is the only one left');

  // the seal covers it: written by hand it would open images; and a record that has none is sealed as before
  const parts = new Function(S.sidecarFunctionSource('cronAuthorityParts') + '\nreturn cronAuthorityParts;')();
  const before = { grants: ['workbench'], agentId: 'agent', prompt: 'p', script: null, workdir: null, noAgent: false, enabledToolsets: null, skills: null, contextFrom: null, runsLine: false, scriptDigest: null };
  const one = Object.assign({ id: 'j', unattendedGrants: ['workbench'], agentId: 'agent', prompt: 'p', model: 'm', provider: 'q', grantDrive: YES });
  const bound = Object.assign({}, before, { model: 'm', provider: 'q', grantDrive: YES });
  A.eq(parts([one])['grant:j'], bound, 'a schedule with one yes is sealed as every earlier version sealed it');
  A.eq(parts([Object.assign({ imagesDrive: other }, one)])['grant:j'], Object.assign({}, bound, { imagesDrive: other }), 'images\' own yes is under the seal');
  A.eq(parts([Object.assign({ imagesDrive: other }, one)], true)['grant:j'], before, 'and the first form is read as it was');
}

// ---------- 3. the list and the edit route ask the rule with the agent's real power ----------
{
  const LIFTED = S.sidecarFunctionSource('routineAccessCovered') + '\n' + S.sidecarFunctionSource('routineAccessFor') + '\nreturn routineAccessFor;';
  const station = o => {
    const failed = [];
    const drives = Object.assign({ now: drive('a', 'b', 'd') }, o);
    const routineAccessFor = new Function('Authorize', 'agentRoster', 'executionEnvironment', 'executionProfiles', 'makeRunAuthority', 'FULL_ACCESS', 'masterBypassOn', 'RoutineAccess', 'grantsPermanent',
      'normalizeUnattendedGrants', 'routineWireRow', 'routineDriveFor', 'failNote', 'authoritySeal', LIFTED)(
      Authorize, new Map([['scout', Object.assign({ agentId: 'scout', approvalMode: 'ask', executionProfile: 'station-gear' }, o.agent)]]),
      { backendIdFor: () => (o.agent && o.agent.executionProfile === 'remote-ssh' ? 'ssh' : 'local'), forAgent: () => null }, executionProfiles, makeRunAuthority, false, () => !!o.bypass, R,
      new Set(o.always || []), normalizeUnattendedGrants, () => ({ provider: 'openrouter', model: 'new/model' }),
      () => { if (drives.now instanceof Error) throw drives.now; return drives.now; }, tag => failed.push(tag), { held: o.held || '' });
    const a = routineAccessFor(Object.assign({ id: 'j', agentId: 'scout', unattendedGrants: ALL, grantDrive: YES }, o.job));
    return [a.active.length, a.missing, a.kind].concat(failed);
  };
  const full = { approvalMode: 'full', executionProfile: 'this-computer' };
  A.eq(station({ now: YES }), [3, [], ''], 'as confirmed');
  A.eq(station({}), [0, ALL, 'instructions'], 'an agent that asks first, after its instructions changed');
  A.eq(station({ agent: full }), [0, [], ''], 'a Full Access agent: its run needs none of it');
  A.eq(station({ agent: Object.assign({}, full, { executionProfile: 'trusted-project' }) }), [0, [], ''], 'kept to its project folders: still nothing');
  A.eq(station({ agent: Object.assign({}, full, { executionProfile: 'remote-ssh' }) }), [0, ['workbench', 'connectors'], 'instructions'], 'on another machine Full Access opens neither this terminal nor these accounts with nobody watching');
  A.eq(station({ bypass: true }), [0, [], ''], 'WORK WITHOUT ASKING for the whole station');
  A.eq(station({ always: ['studio:write'] }), [0, ['workbench', 'connectors'], 'instructions'], 'an Always for images covers images');
  A.eq(station({ held: 'StarNet cannot save permission changes right now.' }), [0, ALL, 'held'], 'permissions that cannot be checked');
  A.eq(station({ now: null }), [0, ALL, 'model'], 'no model to run on');
  A.eq(station({ now: new Error('disk') }), [0, ALL, 'unread', 'cron.grant-drive.instructions'], 'instructions that cannot be read, noted once');
  A.eq(station({ job: { noAgent: true, grantDrive: null } }), [3, [], ''], 'a script-only schedule');
  A.eq(station({ job: { unattendedGrants: undefined } }), [0, [], ''], 'nothing saved');
  A.eq(station({ job: { imagesDrive: drive('a', 'b', 'd') } }), [1, ['workbench', 'connectors'], 'instructions'], 'images allowed on their own');
}

// ---------- 4. asking counts nothing ----------
{
  let now = 1e12;
  const rows = [];
  const store = makeSkillStore({ io: { readAll: () => [], append: r => rows.push(r) }, clock: { now: () => now } });
  A.ok(store.write({ agentId: 'scout', name: 'tidy', summary: 's', body: 'Step 1.', createdBy: 'user' }).ok, 'a skill the schedule loads');
  const bind = new Function('agentRoster', 'GrantedContext', 'skillStore', S.sidecarFunctionSource('routineInstructions') + '\nreturn routineInstructions;')(new Map([['scout', { system: 'You are Scout.' }]]), G, store);
  const views = () => { const s = store.list('scout').find(x => x.name === 'tidy'); return [s.viewCount || 0, s.state]; };
  const first = bind('scout', ['tidy']).digest, counted = views();
  A.ok(/^[0-9a-f]{32}$/.test(bind('scout', ['tidy']).skills.get('tidy')), 'the skill is found and bound');
  A.eq(views(), counted, 'reading it for the card counts no use');
  now += 40 * 86400000;
  store.curate('scout');
  A.eq(views()[1], 'stale', 'left alone for a month it goes stale');
  A.eq(bind('scout', ['tidy']).digest, first, 'which is no change to what the schedule was allowed to run');
  A.eq(views()[1], 'stale', 'and looking does not wake it');
}

// ---------- 5. the list reads a skill's files again only when something about them changed ----------
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routine-access-'));
  try {
    let opened = 0;   // every call that opens, lists or resolves something on disk; asking for a date and a size (lstat) is not one
    const counted = new Proxy(fs, { get: (t, k) => (/^(?:readFileSync|readdirSync|realpathSync|existsSync|openSync)$/.test(String(k)) ? (...a) => { opened++; return t[k](...a); } : t[k]) });
    let now = 1e12;
    const store = makeSkillStore({ clock: { now: () => ++now }, packageStore: makePackageStore({ fs: counted, pathMod: path, root, now: () => now }) });
    const save = e => A.ok(store.manage(Object.assign({ agentId: 'scout', createdBy: 'user' }, e)).ok, 'saved: ' + JSON.stringify(e).slice(0, 80));
    save({ action: 'create', name: 'tidy', summary: 's', body: 'Step 1.' });
    save({ action: 'write_file', target: 'tidy', path: 'references/guide.md', content: 'read me' });
    const dir = path.join(root, 'scout', store.list('scout')[0].id), at = (...p) => path.join(dir, ...p);
    const truth = (name, agent, o) => { const v = store.viewAccessible(agent || 'scout', name || 'tidy', Object.assign({ bump: false }, o)); return v && !v.pendingCandidate ? G.skillDigest(v) : ''; };
    const list = (name, agent, o) => store.digestAccessible(agent || 'scout', name || 'tidy', Object.assign({ kept: true }, o), G.skillDigest);
    // a change by hand lands in a later tick of the disk's clock, as a person's or a program's does
    const byHand = change => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); change(); };
    let was = '';
    const look = (label, moved) => {
      opened = 0;
      const first = list(), read = opened > 0;
      opened = 0;
      const again = list(), quiet = opened === 0;
      A.eq([first === truth(), again === first, read, quiet, first !== was], [true, true, true, true, moved !== false], label + ': the list has what a run would read, read once');
      was = first;
    };
    look('a skill it has not read yet');
    byHand(() => fs.writeFileSync(at('references', 'guide.md'), 'read ME'));
    look('a support file of the same size with other words');
    byHand(() => fs.writeFileSync(at('SKILL.md'), fs.readFileSync(at('SKILL.md'), 'utf8').replace('Step 1.', 'Step 2.')));
    look('its SKILL.md');
    byHand(() => fs.writeFileSync(at('references', 'more.md'), 'more'));
    look('a file added beside another');
    byHand(() => { fs.mkdirSync(at('scripts', 'deep'), { recursive: true }); fs.writeFileSync(at('scripts', 'deep', 'run.js'), '1'); });
    look('a file in a folder the skill did not have');
    byHand(() => fs.writeFileSync(at('scripts', 'deep', 'also.js'), '2'));
    look('a file added deeper down');
    byHand(() => fs.renameSync(at('references', 'more.md'), at('references', 'less.md')));
    look('a file renamed');
    byHand(() => fs.unlinkSync(at('references', 'less.md')));
    look('a file removed');
    byHand(() => fs.unlinkSync(at('SKILL.md')));
    look('its SKILL.md gone: the stored skill serves');
    save({ action: 'edit', target: 'tidy', body: 'Step 3.' });
    look('an edit in StarNet');
    store.viewAccessible('scout', 'tidy', {});
    look('a use, which changes none of it', false);

    // what a run is given and what a yes is recorded for: always the files
    opened = 0; store.digestAccessible('scout', 'tidy', {}, G.skillDigest);
    A.ok(opened > 0, 'without `kept` the files are read, however often it is asked');
    let folders = 0;
    const ways = new Function('routineInstructions', 'routineSkillNames', 'routineSkillRootFor', S.sidecarFunctionSource('routineInstructionsFor') + '\nreturn routineInstructionsFor;')(
      (id, names, where) => where, () => [], () => { folders++; return 'C:/Work/A'; });
    const asks = [[], [undefined], [new Map()]].map(rest => ways({ agentId: 'scout' }, ...rest));
    A.eq(asks.map(w => w.kept), [false, false, true], 'only the list, which hands its Map, may be told by date and size');
    A.eq([folders, asks[0].projectRoot, folders], [0, 'C:/Work/A', 1], 'a schedule\'s folder is looked up when a skill asks for it, not before');
    A.eq((S.readSidecarSource().match(/routineAccessFor\([a-z]+, kept\)/g) || []).length, 2, 'and only the list hands one (the definition and the list)');

    // a read that did not work out is not kept: a file nobody could open for a moment, a skill over the disk limits
    const locked = new Proxy(fs, { get: (t, k) => (k === 'readFileSync' ? (p, ...a) => { opened++; if (/guide\.md$/.test(String(p)) && locked.on) { const e = new Error('EBUSY: resource busy'); e.code = 'EBUSY'; throw e; } return t[k](p, ...a); } : t[k]) });
    const second = makeSkillStore({ clock: { now: () => ++now }, packageStore: makePackageStore({ fs: locked, pathMod: path, root: path.join(root, 'two'), now: () => now }) });
    second.manage({ agentId: 'scout', action: 'create', name: 'tidy', summary: 's', body: 'Step 1.', createdBy: 'user' });
    second.manage({ agentId: 'scout', action: 'write_file', target: 'tidy', path: 'references/guide.md', content: 'read me', createdBy: 'user' });
    fs.writeFileSync(path.join(root, 'two', 'scout', second.list('scout')[0].id, 'references', 'guide.md'), 'by hand');
    const ask = () => { opened = 0; return [second.digestAccessible('scout', 'tidy', { kept: true }, G.skillDigest) === G.skillDigest(second.viewAccessible('scout', 'tidy', { bump: false })), opened > 0]; };
    locked.on = true; const stored = second.digestAccessible('scout', 'tidy', { kept: true }, G.skillDigest);
    locked.on = false; A.ok(second.digestAccessible('scout', 'tidy', { kept: true }, G.skillDigest) !== stored, 'a file that was busy is read as soon as it can be');
    A.eq(ask(), [true, true], 'and what the list says is what a run reads');

    // the same skill a run would load, for every way a name can resolve, and the project folder only when one is shared with it
    let asked = 0;
    const inFolder = p => ({ get projectRoot() { asked++; return p; } });
    const both = (name, agent, o) => [list(name, agent, o), truth(name, agent, o ? { projectRoot: o.projectRoot } : {})];
    const same = (label, want, ...a) => { const [l, t] = both(...a); A.eq([l === t, !!l], [true, want], label); };
    store.digestAccessible('scout', 'tidy', inFolder('C:/Work/A'), G.skillDigest);
    A.eq(asked, 0, 'an agent\'s own skill: no folder is looked up');
    same('another agent\'s private skill is nothing to this one', false, 'tidy', 'nova');
    same('nor is a name nobody has', false, 'nothing here');
    same('by its id', true, store.list('scout')[0].id);
    A.ok(store.share({ agentId: 'scout', target: 'tidy', scope: 'project', projectRoot: 'C:/Work/A', actor: 'user' }).ok, 'shared with a project folder');
    same('in that folder', true, 'tidy', 'nova', { projectRoot: 'c:\\work\\a' });
    same('in another folder', false, 'tidy', 'nova', { projectRoot: 'C:/Work/B' });
    same('with no folder', false, 'tidy', 'nova');
    store.digestAccessible('nova', 'tidy', inFolder('C:/Work/A'), G.skillDigest);
    A.ok(asked > 0, 'and only now is a folder looked up');
    A.ok(store.manage({ agentId: 'nova', action: 'create', name: 'tidy', summary: 'mine', body: 'A draft.', createdBy: 'background-review' }).pending, 'a proposal of the same name');
    same('does not hide the shared one', true, 'tidy', 'nova', { projectRoot: 'C:/Work/A' });
    same('and is no skill on its own', false, 'tidy', 'nova');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

// ---------- 6. asking opens no account ----------
{
  const asked = [];
  const credStore = makeCredentialStore({ profile: Registry.getProviderProfile, normalize: v => Registry.normalizeProviderId(v, 'openrouter'), normalizeId: v => Registry.normalizeProviderId(v, ''),
    usesCodex: Registry.providerUsesCodex, linked: () => { asked.push('linked'); return { url: 'https://cloud.test', apiKey: 'a-linked-device-token' }; }, envFirst: () => '', env: () => '',
    providerIds: () => Registry.providerIds({ includeInactive: true }), shapes: SECRET_SHAPES });
  // everything these functions may use is named here, so a token refresh, a provider or a key store would be a name that is not
  const lifted = new Function('crypto', 'cronWireFor', 'normalizeProvider', 'chatModelId', 'routineInstructionsFor', 'credStore',
    [/const sha32 = [^\n]+/.exec(S.readSidecarSource())[0]].concat(['routineDriveOf', 'routineDriveFor', 'providerRuntimeKey', 'providerRuntimeBaseUrl'].map(n => S.sidecarFunctionSource(n))).join('\n') + '\nreturn routineDriveFor;')(
    require('crypto'), job => ({ provider: job.provider, model: job.model }), v => Registry.normalizeProviderId(v, 'openrouter'), chatModelId, () => ({ digest: 'c'.repeat(32) }), credStore);
  const child = require('child_process'), net = require('net'), held = [];
  const trap = (o, k) => { const real = o[k]; held.push(() => { o[k] = real; }); o[k] = () => { asked.push(k); throw new Error(k + ' was called'); }; };
  for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) trap(child, k);
  for (const k of ['readFileSync', 'openSync', 'readFile']) trap(fs, k);
  trap(net, 'connect'); trap(globalThis, 'fetch');
  const ids = Registry.providerIds({ includeInactive: true }), drives = {};
  let failed = '';
  try { for (const id of ids) drives[id] = lifted({ provider: id, model: 'some-model' }, { kept: new Map() }); } catch (e) { failed = String(e && e.stack || e); }
  for (const back of held) back();
  A.eq(failed, '', 'every provider\'s drive is worked out from what the station already holds');
  A.ok(['codex', 'claude-cli', 'grok', 'kimi', 'starnet', 'openrouter'].every(id => /^d1:[0-9a-f]{32}:(?:[0-9a-f]{32}|-):c{32}$/.test(drives[id])), 'a ChatGPT, Claude, Grok or Kimi sign-in, StarNet credits, a key: an answer at once, nothing awaited: ' + JSON.stringify(Object.keys(drives)));
  A.eq(asked.filter(x => x !== 'linked'), [], 'no request, no program started, no file opened');
  asked.length = 0;
  const one = new Map();
  for (let i = 0; i < 30; i++) lifted({ provider: 'starnet', model: 'm' + i }, { kept: one });
  A.eq(asked.length, 2, 'thirty schedules on StarNet credits look the linked account up once, not once each (its key and its address)');
}

A.report('routine-access.test');
