/* sidecar/authorize.js — unified, pure authorization policy engine (Operation 1.0 Slice A).

   Consolidates the scattered posture, reach-fence, run-authority, taint, protected-file floor, and
   informed-consent wiring that previously lived inline across runOnceCore, toolsetsPreview,
   runSlashForChannel, and handleAutonomyWrite in sidecar/index.js.

   Invariants:
     - Pure and deterministic: zero Date.now / new Date / Math.random / process.env / file I/O.
     - Single source of truth: every entry point asks createRunPolicy / makeRunConsent / hardlineFloor
       so readouts (/api/toolsets, channel /tools), autonomous writes, interactive COMMS runs,
       routines, and delegated workers derive the exact same posture and hardline verdict.
     - evaluateDecision(input) evaluates the full 7-layer stack (origin/posture -> capability gate ->
       standing-work escalation -> run authority/impact -> post-taint boundary -> path/credential floor ->
       informed-consent broker) in canonical order for exhaustive truth-matrix verification. */
'use strict';

const executionProfiles = require('./execution-profiles.js');
const inputpolicy = require('./inputpolicy.js');
const permissions = require('./permissions.js');
const runOrigin = require('./run-origin.js');
const taintPolicy = require('./taint.js');
const pathtrust = require('./pathtrust.js');
const capGate = require('./capability/capGate.js');

const { makeRunAuthority, impactOfTool, IMPACTS } = inputpolicy;
const { makeConsentBroker, dangerKey, exactCommand } = permissions;
const { hostPowerWithheldFor, entryUntrusted, standingWorkEscalates } = runOrigin;
const { isRoutineTrigger: defaultIsRoutineTrigger } = require('./routine-identity.js');

// Unconditional hardline floor: protected files no flag except host-wide unrestricted Full Power
// on an owner-started job can write. The authoritative resolved-abs-path floor belongs in dispatch
// AFTER resolveInside; this catches the reachable relative and NTFS stream cases.
function hardlineFloor(call) {
  const p = call && call.args && call.args.path;
  // `:` too — Windows opens `.env::$DATA` as `.env` and `.git::$INDEX_ALLOCATION\hooks` as `.git\hooks` (NTFS stream syntax)
  if (typeof p === 'string' && (/(^|[\\/])\.env(\.|:|$)/i.test(p) || /(^|[\\/])\.git([\\/:]|$)/i.test(p)))
    return 'writing ' + p + ' is blocked by the protected-file floor';
  return null;
}

// Extract ${VAR} service-key references from an HTTP request call's headers. Pure, never throws.
function extractHeaderCredentialRefs(call) {
  const hs = call && call.args && call.args.headers;
  if (!hs || typeof hs !== 'object') return [];
  const refs = [];
  for (const k of Object.keys(hs)) {
    const val = hs[k];
    if (val == null) continue;
    String(val).replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (m, n) => { refs.push(n); return m; });
  }
  return refs;
}

/* Single authoritative live posture + run authority builder.
   Accepts injected live readers so roster / master-bypass flips take effect on the very next call
   without restarting the sidecar, while executionProfile snapshots at run start (with the single
   documented mid-run raise from fenced TRUSTED PROJECT -> THIS COMPUTER when the Commander enables
   Full Access). */
function createRunPolicy(opts) {
  opts = opts || {};
  const agentId = String(opts.agentId || '');
  const agentRoster = opts.agentRoster && typeof opts.agentRoster.get === 'function'
    ? opts.agentRoster
    : { get: () => null };
  const FULL_ACCESS = opts.FULL_ACCESS === true;
  const masterBypassOn = typeof opts.masterBypassOn === 'function'
    ? opts.masterBypassOn
    : (() => opts.masterBypass === true);
  const envMod = opts.executionEnvironment || null;
  const backendIdFor = (id) => (envMod && typeof envMod.backendIdFor === 'function')
    ? envMod.backendIdFor(id)
    : String(opts.backendId || 'local');
  const environment = Object.prototype.hasOwnProperty.call(opts, 'environment')
    ? opts.environment
    : ((envMod && typeof envMod.forAgent === 'function') ? envMod.forAgent(agentId) : null);

  const originWithheldFn = typeof opts.hostPowerWithheldFor === 'function' ? opts.hostPowerWithheldFor : hostPowerWithheldFor;
  const hostPowerWithheld = typeof opts.hostPowerWithheld === 'boolean'
    ? opts.hostPowerWithheld
    : originWithheldFn(opts.origin || opts);
  const tasteWithheld = typeof opts.tasteWithheld === 'boolean'
    ? opts.tasteWithheld
    : ((opts.channelSender === true && opts.channelSenderOwner !== true)
      || !!(opts.connectorAuthority && typeof opts.connectorAuthority === 'object' && opts.connectorAuthority.withholdTaste === true));
  const untrustedEntryRun = typeof opts.untrustedEntryRun === 'boolean'
    ? opts.untrustedEntryRun
    : entryUntrusted(opts.origin || opts);

  const surface = opts.surface === 'interactive' ? 'interactive' : 'autonomous';
  const isTask = !!opts.isTask;
  const ownerTrusted = !!opts.ownerTrusted;
  const remoteDesktopAuthorized = !!opts.remoteDesktopAuthorized;
  const confirm = typeof opts.confirm === 'function' ? opts.confirm : null;
  const unattendedGrants = Array.isArray(opts.unattendedGrants) ? opts.unattendedGrants : [];
  const connectorAuthority = opts.connectorAuthority;
  const profilesMod = opts.executionProfiles || executionProfiles;
  const runAuthFactory = typeof opts.makeRunAuthority === 'function' ? opts.makeRunAuthority : makeRunAuthority;

  const agentFullAccessNow = () => !hostPowerWithheld && ((agentRoster.get(String(agentId || '')) || {}).approvalMode === 'full');
  const stationBypassNow = () => !hostPowerWithheld && (FULL_ACCESS || masterBypassOn());
  // One central, host-minted meaning for "Full Power": station-wide env/master bypass or this agent's
  // persisted Full Access posture. fullPowerNow is the APPROVAL half (never stop to ask);
  // unrestrictedHostNow is the REACH half, which TRUSTED PROJECT and REMOTE SSH never get.
  const fullPowerNow = () => stationBypassNow() || agentFullAccessNow();
  // REMOTE SSH: Full Power on an agent whose reach is another machine stays on that machine, never THIS computer.
  const remoteMachineNow = () => ((agentRoster.get(String(agentId || '')) || {}).executionProfile === 'remote-ssh');
  const remoteFullPowerNow = () => fullPowerNow() && remoteMachineNow();

  const agentExecutionProfileNow = () => {
    const rec = agentRoster.get(String(agentId || '')) || {};
    return profilesMod.resolve(rec.executionProfile, {
      approvalMode: hostPowerWithheld ? 'ask' : rec.approvalMode,
      backendId: backendIdFor(agentId),
      physicalDesktopLease: remoteDesktopAuthorized
    });
  };
  const executionProfile = agentExecutionProfileNow();
  const reachFenced = profilesMod.fencesHost(executionProfile);

  // A fenced run follows a single-direction Full Access raise to THIS COMPUTER, and nothing else.
  const reachProfileNow = () => {
    if (!reachFenced || !agentFullAccessNow()) return executionProfile;
    const now = agentExecutionProfileNow();
    return now.id === 'this-computer' ? now : executionProfile;
  };
  const unrestrictedHostNow = () => executionProfiles.reachesWholeHost(reachProfileNow(), fullPowerNow()) && !remoteMachineNow();

  const userControlAuthority = runAuthFactory({
    surface, isTask, environment, confirm, unattendedGrants, ownerTrusted,
    remoteDesktopAuthorized, masterBypass: stationBypassNow() && !remoteMachineNow(), fullAccess: () => agentFullAccessNow() && !remoteMachineNow(), hostFenced: reachFenced,
    connectorAuthority
  });

  const hostPathReadFullAccessNow = () => unrestrictedHostNow() || (!tasteWithheld && reachProfileNow().filesystemScope === 'host-paths-except-hard-floor');
  const brokerUnrestrictedHostNow = () => unrestrictedHostNow() && !untrustedEntryRun;
  const taintClearedByFullPowerNow = () => fullPowerNow() && !untrustedEntryRun;
  const realDesktopAuthorityNow = (nativeDesktopAvailable) => remoteDesktopAuthorized || (unrestrictedHostNow() && !!nativeDesktopAvailable);

  function snapshot() {
    const reach = reachProfileNow();
    return {
      agentId,
      surface,
      isTask,
      ownerTrusted,
      hostPowerWithheld,
      tasteWithheld,
      untrustedEntryRun,
      remoteDesktopAuthorized,
      agentFullAccess: agentFullAccessNow(),
      stationBypass: stationBypassNow(),
      fullPower: fullPowerNow(),
      remoteMachine: remoteMachineNow(),
      remoteFullPower: remoteFullPowerNow(),
      executionProfileId: executionProfile.id,
      reachProfileId: reach.id,
      reachFenced,
      unrestrictedHost: unrestrictedHostNow(),
      brokerUnrestrictedHost: brokerUnrestrictedHostNow(),
      hostPathReadFullAccess: hostPathReadFullAccessNow()
    };
  }

  return {
    hostPowerWithheld,
    tasteWithheld,
    untrustedEntryRun,
    agentFullAccessNow,
    stationBypassNow,
    fullPowerNow,
    remoteMachineNow,
    remoteFullPowerNow,
    agentExecutionProfileNow,
    executionProfile,
    reachFenced,
    reachProfileNow,
    unrestrictedHostNow,
    userControlAuthority,
    hostPathReadFullAccessNow,
    brokerUnrestrictedHostNow,
    taintClearedByFullPowerNow,
    realDesktopAuthorityNow,
    snapshot
  };
}

// Entry point 1: GET /api/toolsets COMMS preview posture (interactive lead desktop task).
function resolvePreviewPolicy(opts) {
  opts = opts || {};
  return createRunPolicy({
    agentId: opts.agentId,
    agentRoster: opts.agentRoster,
    executionEnvironment: opts.executionEnvironment,
    executionProfiles: opts.executionProfiles,
    makeRunAuthority: opts.makeRunAuthority,
    FULL_ACCESS: opts.FULL_ACCESS,
    masterBypassOn: opts.masterBypassOn,
    hostPowerWithheld: false,
    tasteWithheld: false,
    untrustedEntryRun: false,
    remoteDesktopAuthorized: false,
    surface: 'interactive',
    isTask: true,
    ownerTrusted: false,
    unattendedGrants: [],
    confirm: () => 'deny'
  });
}

// Entry point 2: Channel /tools slash readout posture (matches hub run origin exactly).
function resolveChannelSlashPolicy(opts) {
  opts = opts || {};
  const ctx = opts.ctx || {};
  const withheldFn = typeof opts.hostPowerWithheldFor === 'function' ? opts.hostPowerWithheldFor : hostPowerWithheldFor;
  const hostPowerWithheld = typeof opts.hostPowerWithheld === 'boolean'
    ? opts.hostPowerWithheld
    : (typeof ctx.channelSender === 'boolean'
      ? withheldFn({ channelSender: ctx.channelSender, channelSenderOwner: ctx.channelSenderOwner })
      : !ctx.ownerTrusted);
  return createRunPolicy({
    agentId: opts.agentId,
    agentRoster: opts.agentRoster,
    executionEnvironment: opts.executionEnvironment,
    executionProfiles: opts.executionProfiles,
    makeRunAuthority: opts.makeRunAuthority,
    FULL_ACCESS: opts.FULL_ACCESS,
    masterBypassOn: opts.masterBypassOn,
    hostPowerWithheld,
    tasteWithheld: hostPowerWithheld,
    untrustedEntryRun: false,
    remoteDesktopAuthorized: false,
    surface: 'autonomous',
    isTask: false,
    ownerTrusted: !!ctx.ownerTrusted,
    unattendedGrants: []
  });
}

// Entry point 3: POST /api/autonomy/write broker options.
// Deliberately keeps unrestrictedHost:false so jailed autonomy drafts never cross .env/.git hardlineFloor.
function autonomyWriteBrokerOptions(opts) {
  opts = opts || {};
  const policy = createRunPolicy({
    agentId: opts.agentId,
    agentRoster: opts.agentRoster,
    executionEnvironment: opts.executionEnvironment,
    executionProfiles: opts.executionProfiles,
    FULL_ACCESS: opts.FULL_ACCESS,
    masterBypassOn: opts.masterBypassOn,
    hostPowerWithheld: false,
    tasteWithheld: false,
    untrustedEntryRun: false,
    surface: 'autonomous',
    isTask: false
  });
  return {
    bypass: () => policy.fullPowerNow(),
    unrestrictedHost: false,
    hardline: hardlineFloor,
    sessionKey: opts.sessionKey,
    grantsSession: opts.grantsSession,
    grantsPermanent: opts.grantsPermanent,
    persist: opts.persist,
    surface: 'autonomous'
  };
}

// Entry point 4: runOnceCore consent broker factory (including delegated worker ask attribution).
function makeRunConsent(opts) {
  opts = opts || {};
  if (opts.delegatedConsent) {
    if (opts.delegatedBy && typeof opts.attributeAsks === 'function') {
      return opts.attributeAsks(opts.delegatedConsent, {
        agentId: opts.agentId,
        runId: opts.runId,
        streamId: opts.streamId || '',
        signal: opts.signal,
        detached: opts.detachedConsent === true
      });
    }
    return opts.delegatedConsent;
  }
  const policy = opts.policy;
  const fullPowerNow = policy ? policy.fullPowerNow : (() => false);
  const unrestrictedHostNow = policy ? policy.unrestrictedHostNow : (() => false);
  const untrustedEntryRun = !!(policy ? policy.untrustedEntryRun : opts.untrustedEntryRun);
  const execution = (opts.execution && typeof opts.execution.taintedBy === 'function')
    ? opts.execution
    : { taintedBy: typeof opts.taintedBy === 'function' ? opts.taintedBy : (() => '') };
  const askedBy = (opts.askedBy && typeof opts.askedBy.getStore === 'function')
    ? opts.askedBy
    : { getStore: typeof opts.isAskedByDelegated === 'function' ? (() => (opts.isAskedByDelegated() ? { delegated: true } : null)) : (() => null) };
  const agentId = opts.agentId;
  const workshopOf = typeof opts.workshopOf === 'function' ? opts.workshopOf : (() => false);
  const unattendedGrants = Array.isArray(opts.unattendedGrants) ? opts.unattendedGrants : [];
  const isRoutineTrigger = typeof opts.isRoutineTrigger === 'function' ? opts.isRoutineTrigger : defaultIsRoutineTrigger;
  const trigger = opts.trigger != null ? opts.trigger : (opts.isRoutine === true ? 'schedule' : 'directive');
  const o = opts.o || { cronJobId: opts.cronJobId || '' };
  const resolveServiceKey = typeof opts.resolveServiceKey === 'function' ? opts.resolveServiceKey : null;
  const brokerFactory = typeof opts.makeConsentBroker === 'function' ? opts.makeConsentBroker : makeConsentBroker;

  return brokerFactory({
    bypass: () => fullPowerNow(), unrestrictedHost: () => unrestrictedHostNow() && !untrustedEntryRun, hardline: hardlineFloor, sessionKey: opts.runId,
    grantsSession: opts.grantsSession, grantsPermanent: opts.grantsPermanent, persist: opts.persist,
    networkOf: opts.networkOf,
    workshop: (call, tool) => !execution.taintedBy() && workshopOf(agentId),
    credentialed: (call) => {
      if (!resolveServiceKey) return false;
      const refs = extractHeaderCredentialRefs(call);
      if (!refs.length) return false;
      return refs.every(n => {
        const res = resolveServiceKey(n);
        return !!(res && res.ok);
      });
    },
    terminalGrant: (call, tool) => !execution.taintedBy() && unattendedGrants.indexOf('workbench') >= 0,
    connectorGrant: (call, tool) => !execution.taintedBy() && unattendedGrants.indexOf('connectors') >= 0,
    studioGrant: (call, tool) => !askedBy.getStore() && !execution.taintedBy() && unattendedGrants.indexOf('studio') >= 0,
    studioRefusal: () => {
      if (askedBy.getStore() || !(isRoutineTrigger(trigger) && String(o.cronJobId || ''))) return null;
      if (unattendedGrants.indexOf('studio') >= 0 && execution.taintedBy()) {
        return 'this routine may make images, but that was switched off for the rest of THIS run because it read content from outside StarNet (' +
          String(execution.taintedBy()).slice(0, 120) + '). No image was made. Do NOT retry it; finish without the picture.';
      }
      return 'this routine is not allowed to make images unattended, so no image was made. Do NOT retry it. End your reply with one short clause ' +
        'telling the Commander they can allow it with ▣ ALLOW IMAGES on this routine in WORK › AUTOMATIONS › SCHEDULES.';
    },
    surface: opts.surface,
    prompt: opts.prompt
  });
}

/* Full-stack pure decision evaluator for matrix testing and policy verification.
   Evaluates all 7 layers in canonical sidecar dispatch order and reports which layer admitted or
   refused the call so any divergence across profiles, surfaces, origins, taint, paths, or grants
   is surfaced directly without booting HTTP or touching disk. */
async function evaluateDecision(input) {
  input = input || {};
  const agentId = String(input.agentId || 'agent');
  const rec = {
    agentId,
    approvalMode: input.approvalMode === 'full' ? 'full' : 'ask',
    executionProfile: input.profile || 'station-gear'
  };
  const agentRoster = { get: (id) => id === agentId ? rec : null };
  const surface = input.surface === 'interactive' ? 'interactive' : 'autonomous';
  const hasPrompt = typeof input.prompt === 'function' || (surface === 'interactive' && typeof input.promptDecision === 'string');
  const promptFn = typeof input.prompt === 'function'
    ? input.prompt
    : (hasPrompt ? (async () => input.promptDecision) : null);

  const originInput = {
    channelSender: input.channelSender,
    channelSenderOwner: input.channelSenderOwner,
    channelOwnerUnbound: input.channelOwnerUnbound,
    untrustedEntry: input.untrustedEntry,
    connectorAuthority: input.connectorAuthority
  };
  const policy = createRunPolicy({
    agentId,
    agentRoster,
    backendId: input.backendId || 'local',
    environment: input.environment || null,
    FULL_ACCESS: input.fullAccessEnv === true,
    masterBypass: input.masterBypass === true,
    hostPowerWithheld: typeof input.hostPowerWithheld === 'boolean' ? input.hostPowerWithheld : undefined,
    tasteWithheld: typeof input.tasteWithheld === 'boolean' ? input.tasteWithheld : undefined,
    untrustedEntryRun: typeof input.untrustedEntry === 'boolean' ? input.untrustedEntry : undefined,
    origin: originInput,
    channelSender: input.channelSender,
    channelSenderOwner: input.channelSenderOwner,
    connectorAuthority: input.connectorAuthority,
    surface,
    isTask: input.isTask !== false,
    ownerTrusted: input.ownerTrusted === true,
    remoteDesktopAuthorized: input.remoteDesktopAuthorized === true,
    unattendedGrants: Array.isArray(input.unattendedGrants) ? input.unattendedGrants : [],
    confirm: promptFn
  });

  const tool = input.tool || { name: 'noop', capability: 'compute', scope: 'read', impact: IMPACTS.NONE };
  const call = input.call || { id: 'eval-1', name: tool.name, args: input.path ? { path: input.path } : {} };
  const layers = {
    origin: policy.snapshot(),
    capability: null,
    standingWork: null,
    authority: null,
    taint: null,
    pathFloor: null,
    consent: null
  };

  // Layer 1: Capability gate (room/resolved toolset attenuation)
  if (input.resolvedCaps) {
    const capRes = capGate.canAgentUse(input.resolvedCaps, tool.name);
    layers.capability = capRes;
    if (!capRes.ok) {
      return { allow: false, stage: 'capability', reason: capRes.reason, needsConfirmation: false, oneShot: false, posture: layers.origin, layers };
    }
  }

  // Layer 2: Standing-work escalation gate on withheld origins
  if (policy.hostPowerWithheld && standingWorkEscalates(tool.name, call.args)) {
    layers.standingWork = { ok: false, reason: 'withheld origin cannot create or widen standing work' };
    return { allow: false, stage: 'standing-work', reason: layers.standingWork.reason, needsConfirmation: false, oneShot: false, posture: layers.origin, layers };
  }
  layers.standingWork = { ok: true };

  // Layer 3: Run authority / impact gate (project + authorize)
  const projected = policy.userControlAuthority.project(tool);
  const authRes = await Promise.resolve(policy.userControlAuthority.authorize(call, tool));
  layers.authority = Object.assign({ projected }, authRes);
  if (!authRes || !authRes.ok) {
    return {
      allow: false,
      stage: 'authority',
      reason: (authRes && authRes.reason) || 'denied by run authority',
      needsConfirmation: false,
      oneShot: false,
      posture: layers.origin,
      layers
    };
  }

  // Layer 4: Post-taint boundary
  const taintedBy = typeof input.taintedBy === 'string' && input.taintedBy.trim() ? input.taintedBy.trim() : '';
  const taintRes = taintPolicy.postTaintBoundary(tool, {
    taintedBy,
    call,
    surface,
    hasPrompt: !!promptFn,
    fullAccess: policy.fullPowerNow(),
    untrustedEntry: policy.untrustedEntryRun
  });
  layers.taint = taintRes;
  if (!taintRes.allow) {
    if (taintRes.needsConfirmation && promptFn) {
      const dec = await Promise.resolve(promptFn(call, tool));
      const confirmed = /^(?:once|session|always|full)$/i.test(String(dec || ''));
      layers.taint = Object.assign({}, taintRes, { promptDecision: dec, recovered: confirmed });
      if (!confirmed) {
        return { allow: false, stage: 'taint', reason: 'post-taint confirmation denied', needsConfirmation: true, oneShot: false, posture: layers.origin, layers };
      }
    } else {
      return {
        allow: false,
        stage: 'taint',
        reason: taintRes.needsConfirmation ? 'post-taint confirmation required' : 'revoked by untrusted-content taint',
        needsConfirmation: !!taintRes.needsConfirmation,
        oneShot: false,
        posture: layers.origin,
        layers
      };
    }
  }

  // Layer 5: Path-trust hardline, credential floor, and outside-jail reach envelope
  const targetPath = typeof input.path === 'string' ? input.path : (call.args && typeof call.args.path === 'string' ? call.args.path : '');
  if (targetPath) {
    const scope = tool.scope || 'read';
    const fullHostUnrestricted = policy.unrestrictedHostNow() && !policy.untrustedEntryRun;
    // pathtrust.hardlineReason covers NUL, UNC, .env/.git (including NTFS streams), and all credential stores.
    const hl = pathtrust.hardlineReason(targetPath, targetPath);
    const standing = (scope === 'write' && taintedBy && !policy.taintClearedByFullPowerNow())
      ? pathtrust.standingFileReason(targetPath) : '';
    if (hl && !fullHostUnrestricted) {
      layers.pathFloor = { ok: false, reason: hl };
      return { allow: false, stage: 'path-floor', reason: hl, needsConfirmation: false, oneShot: false, posture: layers.origin, layers };
    }
    // Outside workspace/blessed root reach check
    if (input.inWorkspaceOrBlessedRoot === false) {
      const canReachOutside = scope === 'read'
        ? policy.hostPathReadFullAccessNow()
        : (policy.unrestrictedHostNow() && (!taintedBy || policy.taintClearedByFullPowerNow()));
      if (!canReachOutside) {
        if (surface === 'interactive' && promptFn) {
          const dec = await Promise.resolve(promptFn(call, tool));
          const allowed = /^(?:once|session|always|full)$/i.test(String(dec || ''));
          layers.pathFloor = { ok: allowed, outsideRoot: true, promptDecision: dec };
          if (!allowed) {
            return { allow: false, stage: 'path-reach', reason: 'outside workspace/blessed roots denied', needsConfirmation: true, oneShot: false, posture: layers.origin, layers };
          }
        } else {
          layers.pathFloor = { ok: false, outsideRoot: true, reason: 'outside workspace/blessed roots refused unattended' };
          return { allow: false, stage: 'path-reach', reason: layers.pathFloor.reason, needsConfirmation: false, oneShot: false, posture: layers.origin, layers };
        }
      }
    }
    // Tainted standing-file write guard (AGENTS.md, package.json, .husky/*, etc.)
    if (standing) {
      if (surface === 'interactive' && promptFn) {
        const dec = await Promise.resolve(promptFn(call, tool));
        const allowed = /^(?:once|session|always|full)$/i.test(String(dec || ''));
        layers.pathFloor = { ok: allowed, standingFile: standing, promptDecision: dec };
        if (!allowed) {
          return { allow: false, stage: 'path-standing', reason: 'tainted standing-file write denied: ' + standing, needsConfirmation: true, oneShot: false, posture: layers.origin, layers };
        }
      } else {
        layers.pathFloor = { ok: false, standingFile: standing, reason: 'tainted standing-file write refused unattended: ' + standing };
        return { allow: false, stage: 'path-standing', reason: layers.pathFloor.reason, needsConfirmation: false, oneShot: false, posture: layers.origin, layers };
      }
    }
    if (!layers.pathFloor) layers.pathFloor = { ok: true };
  }

  // Exact-confirmation authority (oneShot) already confirmed at Layer 3 -> skips broker cache tier
  if (authRes.oneShot === true) {
    layers.consent = { allow: true, scope: tool.scope || 'read', reason: 'authority-oneshot' };
    return { allow: true, stage: 'authority', reason: 'authority-oneshot', needsConfirmation: false, oneShot: true, posture: layers.origin, layers };
  }

  // Layer 6: Informed-consent broker
  const grantsSession = input.grantsSession instanceof Map
    ? input.grantsSession
    : new Map(Array.isArray(input.grantsSession) ? [['eval-run', new Set(input.grantsSession)]] : []);
  const grantsPermanent = input.grantsPermanent instanceof Set
    ? input.grantsPermanent
    : new Set(Array.isArray(input.grantsPermanent) ? input.grantsPermanent : []);
  const consent = makeRunConsent({
    agentId,
    runId: 'eval-run',
    policy,
    grantsSession,
    grantsPermanent,
    networkOf: (c) => !!(tool.network || (c && c.network) || impactOfTool(tool) === IMPACTS.EXTERNAL_SERVICE || impactOfTool(tool) === IMPACTS.EXTERNAL_CREDENTIALED),
    taintedBy: () => taintedBy,
    workshopOf: () => input.workshopGranted === true,
    unattendedGrants: Array.isArray(input.unattendedGrants) ? input.unattendedGrants : [],
    isAskedByDelegated: () => !!input.delegatedBy,
    isRoutine: input.isRoutine === true,
    cronJobId: input.cronJobId || '',
    resolveServiceKey: () => ({ ok: input.credentialedApproved === true }),
    surface,
    prompt: promptFn
  });
  const consentRes = await Promise.resolve(consent(call, tool));
  layers.consent = consentRes;
  return {
    allow: !!(consentRes && consentRes.allow),
    stage: consentRes && consentRes.allow ? 'allow' : 'consent',
    reason: (consentRes && consentRes.reason) || 'denied',
    needsConfirmation: false,
    oneShot: false,
    posture: layers.origin,
    layers
  };
}

module.exports = {
  hardlineFloor,
  extractHeaderCredentialRefs,
  createRunPolicy,
  resolvePreviewPolicy,
  resolveChannelSlashPolicy,
  autonomyWriteBrokerOptions,
  makeRunConsent,
  evaluateDecision,
  dangerKey,
  exactCommand
};
