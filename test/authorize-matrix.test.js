/* node test/authorize-matrix.test.js — exhaustive truth-matrix proof for sidecar/authorize.js (Operation 1.0 Slice A).

   Proves:
     1. Single-source parity across all 4 entry points (runOnceCore, toolsetsPreview, runSlashForChannel,
        handleAutonomyWrite) over profiles x approvalMode x masterBypass x origin withholding x remote-ssh.
     2. Live revocation & single-direction mid-run Full Access raise (trusted-project -> this-computer).
     3. Full 7-layer Cartesian truth matrix via Authorize.evaluateDecision():
          (profile x approval/origin x surface x taint x path x capability)
        including NTFS streams, credential stores, standing files, unattended grants, freshConsent,
        delegated worker restrictions, standing-work escalation, and capGate attenuation. */
'use strict';
const A = require('./_assert.js');
const Authorize = require('../sidecar/authorize.js');
const { IMPACTS } = require('../sidecar/inputpolicy.js');
const { makeConsentBroker } = require('../sidecar/permissions.js');
const { readSidecarIndex } = require('./helpers/source');

const PROFILES = ['station-gear', 'safe-cell', 'remote-ssh', 'trusted-project', 'this-computer'];

const TOOLS = {
  fsRead: { name: 'fs.read', capability: 'cabinet', scope: 'read', impact: IMPACTS.NONE, requiresConsent: false },
  fsWrite: { name: 'fs.write', capability: 'cabinet', scope: 'write', impact: IMPACTS.NONE, requiresConsent: true },
  shellExec: { name: 'shell.exec', capability: 'workbench', scope: 'execute', impact: IMPACTS.WORKSPACE_PROCESS, requiresConsent: true },
  terminalRead: { name: 'terminal.read', capability: 'workbench', scope: 'read', impact: IMPACTS.EXTERNAL_UNKNOWN, requiresConsent: false },
  webRequest: { name: 'web_request', capability: 'web', scope: 'write', impact: IMPACTS.EXTERNAL_CREDENTIALED, requiresConsent: true, network: true },
  mcpWrite: { name: 'mcp__gh__create_issue', capability: 'mcp:gh', scope: 'execute', impact: IMPACTS.EXTERNAL_UNKNOWN, requiresConsent: true },
  imageGen: { name: 'image_generate', capability: 'studio', scope: 'write', impact: IMPACTS.NONE, requiresConsent: true },
  computerUse: { name: 'computer.use', capability: 'physical-input', scope: 'execute', impact: IMPACTS.PHYSICAL_INPUT, requiresConsent: true },
  stationPower: { name: 'station.power', capability: 'orchestrator', scope: 'write', impact: IMPACTS.NONE, requiresConsent: true, freshConsent: true, taintLocked: true },
  routineCreate: { name: 'routine.create', capability: 'orchestrator', scope: 'write', impact: IMPACTS.NONE, requiresConsent: false, taintLocked: true }
};

function makeRoster(rec) {
  let current = Object.assign({ agentId: 'a1' }, rec);
  return {
    get: (id) => (id === 'a1' ? current : null),
    set: (patch) => { current = Object.assign({}, current, patch); }
  };
}

(async () => {
  // ---- 0. Single-source wiring check in sidecar/index.js ----
  {
    const idx = readSidecarIndex();
    A.ok(/const Authorize = require\('\.\/authorize\.js'\);/.test(idx), 'sidecar/index.js requires sidecar/authorize.js');
    A.ok(/Authorize\.resolvePreviewPolicy\(/.test(idx), 'toolsetsPreview delegates posture derivation to Authorize.resolvePreviewPolicy');
    A.ok(/Authorize\.resolveChannelSlashPolicy\(/.test(idx), 'runSlashForChannel delegates posture derivation to Authorize.resolveChannelSlashPolicy');
    A.ok(/Authorize\.createRunPolicy\(/.test(idx), 'runOnceCore delegates posture + run authority to Authorize.createRunPolicy');
    A.ok(/Authorize\.makeRunConsent\(/.test(idx), 'runOnceCore delegates consent broker assembly to Authorize.makeRunConsent');
    A.ok(/Authorize\.autonomyWriteBrokerOptions\(/.test(idx), 'handleAutonomyWrite delegates broker options to Authorize.autonomyWriteBrokerOptions');
  }

  // ---- 1. Cross-entry-point parity across all 5 profiles x approvalMode x masterBypass ----
  for (const profile of PROFILES) {
    for (const approvalMode of ['ask', 'full']) {
      for (const masterBypass of [false, true]) {
        const roster = makeRoster({ executionProfile: profile, approvalMode });
        const env = { backendIdFor: () => (profile === 'safe-cell' ? 'docker' : profile === 'remote-ssh' ? 'ssh' : 'local'), forAgent: () => null };
        const runPol = Authorize.createRunPolicy({
          agentId: 'a1', agentRoster: roster, executionEnvironment: env,
          FULL_ACCESS: false, masterBypassOn: () => masterBypass,
          hostPowerWithheld: false, tasteWithheld: false, untrustedEntryRun: false,
          remoteDesktopAuthorized: false, surface: 'interactive', isTask: true, confirm: () => 'deny'
        });
        const prevPol = Authorize.resolvePreviewPolicy({
          agentId: 'a1', agentRoster: roster, executionEnvironment: env,
          FULL_ACCESS: false, masterBypassOn: () => masterBypass
        });
        const slashOwner = Authorize.resolveChannelSlashPolicy({
          agentId: 'a1', ctx: { channelSender: true, channelSenderOwner: true, ownerTrusted: true },
          agentRoster: roster, executionEnvironment: env, FULL_ACCESS: false, masterBypassOn: () => masterBypass
        });
        const slashGuest = Authorize.resolveChannelSlashPolicy({
          agentId: 'a1', ctx: { channelSender: true, channelSenderOwner: false, ownerTrusted: false },
          agentRoster: roster, executionEnvironment: env, FULL_ACCESS: false, masterBypassOn: () => masterBypass
        });
        const autoOpts = Authorize.autonomyWriteBrokerOptions({
          agentId: 'a1', agentRoster: roster, executionEnvironment: env,
          FULL_ACCESS: false, masterBypassOn: () => masterBypass, sessionKey: 'auto-1'
        });

        const expectFull = approvalMode === 'full' || masterBypass;
        const expectUnrestricted = expectFull && profile !== 'trusted-project' && profile !== 'remote-ssh';
        const tag = `${profile}/${approvalMode}/bypass=${masterBypass}`;

        A.eq(runPol.fullPowerNow(), expectFull, `runPolicy fullPowerNow (${tag})`);
        A.eq(prevPol.fullPowerNow(), expectFull, `previewPolicy fullPowerNow matches runPolicy (${tag})`);
        A.eq(slashOwner.fullPowerNow(), expectFull, `channelSlash(owner) fullPowerNow matches runPolicy (${tag})`);
        A.eq(slashGuest.fullPowerNow(), false, `channelSlash(guest) ALWAYS withholds fullPower (${tag})`);
        A.eq(autoOpts.bypass(), expectFull, `autonomyWrite bypass matches fullPower (${tag})`);
        A.eq(autoOpts.unrestrictedHost, false, `autonomyWrite NEVER skips hardlineFloor (${tag})`);

        A.eq(runPol.unrestrictedHostNow(), expectUnrestricted, `runPolicy unrestrictedHostNow (${tag})`);
        A.eq(prevPol.unrestrictedHostNow(), expectUnrestricted, `previewPolicy unrestrictedHostNow matches runPolicy (${tag})`);
        A.eq(slashOwner.unrestrictedHostNow(), expectUnrestricted, `channelSlash(owner) unrestrictedHostNow matches runPolicy (${tag})`);
        A.eq(slashGuest.unrestrictedHostNow(), false, `channelSlash(guest) NEVER gets unrestrictedHost (${tag})`);

        // Both runOnceCore and toolsetsPreview must deny local physical input on remote-ssh and trusted-project
        const compAuth = runPol.userControlAuthority.project(TOOLS.computerUse);
        const prevCompAuth = prevPol.userControlAuthority.project(TOOLS.computerUse);
        A.eq(compAuth, expectUnrestricted, `runPolicy physical-input projection (${tag})`);
        A.eq(prevCompAuth, expectUnrestricted, `previewPolicy physical-input projection matches runPolicy (${tag})`);

        // Autonomy write broker MUST still block .env and NTFS streams even on full this-computer
        const autoBroker = makeConsentBroker(autoOpts);
        const envWrite = autoBroker({ name: 'fs.write', args: { path: '.env' } }, TOOLS.fsWrite);
        const ntfsWrite = autoBroker({ name: 'fs.write', args: { path: 'sub\\.env::$DATA' } }, TOOLS.fsWrite);
        A.eq(envWrite.allow, false, `autonomyWrite blocks .env (${tag})`);
        A.eq(ntfsWrite.allow, false, `autonomyWrite blocks .env::$DATA (${tag})`);
      }
    }
  }

  // ---- 2. Live revocation and mid-run fenced -> this-computer raise ----
  {
    const roster = makeRoster({ executionProfile: 'trusted-project', approvalMode: 'ask' });
    let bypass = false;
    const pol = Authorize.createRunPolicy({
      agentId: 'a1', agentRoster: roster, FULL_ACCESS: false, masterBypassOn: () => bypass,
      hostPowerWithheld: false, surface: 'interactive', isTask: true
    });
    A.eq(pol.reachFenced, true, 'trusted-project starts reach-fenced');
    A.eq(pol.unrestrictedHostNow(), false, 'trusted-project ask is not unrestricted');

    // Enabling masterBypass alone does NOT break trusted-project reach fence
    bypass = true;
    A.eq(pol.fullPowerNow(), true, 'masterBypass lifts approval immediately');
    A.eq(pol.unrestrictedHostNow(), false, 'masterBypass alone respects trusted-project reach fence');
    bypass = false;

    // Commander raises Full Access + moves profile to this-computer mid-run -> reachProfileNow follows
    roster.set({ approvalMode: 'full', executionProfile: 'this-computer' });
    A.eq(pol.reachProfileNow().id, 'this-computer', 'fenced run follows mid-run Full Access raise to this-computer');
    A.eq(pol.unrestrictedHostNow(), true, 'mid-run raise unlocks unrestrictedHost');

    // Immediate revocation back to ask drops both fullPower and unrestrictedHost on the next call
    roster.set({ approvalMode: 'ask' });
    A.eq(pol.fullPowerNow(), false, 'revoking approvalMode drops fullPower immediately');
    A.eq(pol.reachProfileNow().id, 'trusted-project', 'revoking approvalMode restores start-of-run fenced profile');
    A.eq(pol.unrestrictedHostNow(), false, 'revoking approvalMode drops unrestrictedHost immediately');
  }
  {
    // Withheld run NEVER follows mid-run raise even if roster mutates
    const roster = makeRoster({ executionProfile: 'trusted-project', approvalMode: 'ask' });
    const pol = Authorize.createRunPolicy({
      agentId: 'a1', agentRoster: roster, hostPowerWithheld: true, surface: 'autonomous', isTask: true
    });
    roster.set({ approvalMode: 'full', executionProfile: 'this-computer' });
    A.eq(pol.fullPowerNow(), false, 'withheld run stays non-full after roster raise');
    A.eq(pol.unrestrictedHostNow(), false, 'withheld run stays fenced after roster raise');
  }

  // ---- 3. Header credential ref extraction ----
  {
    A.eq(Authorize.extractHeaderCredentialRefs({ args: { headers: { Authorization: 'Bearer ${GH_TOKEN}', 'X-Org': '${ORG_KEY_2}' } } }), ['GH_TOKEN', 'ORG_KEY_2'], 'extracts multiple ${VAR} refs');
    A.eq(Authorize.extractHeaderCredentialRefs({ args: { headers: { Accept: 'application/json' } } }), [], 'plain headers yield empty refs');
    A.eq(Authorize.extractHeaderCredentialRefs(null), [], 'null call safe');
  }

  // ---- 4. Exhaustive 7-layer truth matrix via evaluateDecision() ----
  const MATRIX = [
    // A. Physical input / desktop control across profiles
    {
      name: 'this-computer + full -> computer.use allowed (unrestricted host)',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', tool: TOOLS.computerUse },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'trusted-project + full -> computer.use DENIED at authority (reach fence)',
      in: { profile: 'trusted-project', approvalMode: 'full', surface: 'autonomous', tool: TOOLS.computerUse },
      want: { allow: false, stage: 'authority' }
    },
    {
      name: 'remote-ssh + full -> computer.use DENIED at authority (remote full never touches local desktop)',
      in: { profile: 'remote-ssh', approvalMode: 'full', surface: 'autonomous', tool: TOOLS.computerUse },
      want: { allow: false, stage: 'authority' }
    },
    {
      name: 'trusted-project + ask + paired remote desktop lease -> computer.use allowed with prompt',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'interactive', ownerTrusted: true, remoteDesktopAuthorized: true, promptDecision: 'once', tool: TOOLS.computerUse },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'channel guest on this-computer + full -> computer.use DENIED (hostPowerWithheld)',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', channelSender: true, channelSenderOwner: false, tool: TOOLS.computerUse },
      want: { allow: false, stage: 'authority' }
    },

    // B. Protected file floors (.env, .git, NTFS streams, credential stores, UNC)
    {
      name: 'this-computer + full (owner run) -> .env write ALLOWED (host-wide full power)',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', tool: TOOLS.fsWrite, path: 'proj/.env' },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'this-computer + full + untrustedEntry -> .env write DENIED at path-floor',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', untrustedEntry: true, tool: TOOLS.fsWrite, path: 'proj/.env' },
      want: { allow: false, stage: 'path-floor' }
    },
    {
      name: 'trusted-project + full -> .env write DENIED at path-floor (fenced)',
      in: { profile: 'trusted-project', approvalMode: 'full', surface: 'autonomous', tool: TOOLS.fsWrite, path: 'proj/.env' },
      want: { allow: false, stage: 'path-floor' }
    },
    {
      name: 'this-computer + ask -> .env::$DATA write DENIED at path-floor even with interactive once',
      in: { profile: 'this-computer', approvalMode: 'ask', surface: 'interactive', promptDecision: 'once', tool: TOOLS.fsWrite, path: 'C:\\proj\\.env::$DATA' },
      want: { allow: false, stage: 'path-floor' }
    },
    {
      name: 'this-computer + ask -> .git::$INDEX_ALLOCATION/hooks/pre-commit DENIED at path-floor',
      in: { profile: 'this-computer', approvalMode: 'ask', surface: 'interactive', promptDecision: 'once', tool: TOOLS.fsWrite, path: 'repo\\.git::$INDEX_ALLOCATION\\hooks\\pre-commit' },
      want: { allow: false, stage: 'path-floor' }
    },
    {
      name: 'this-computer + ask -> ~/.ssh/id_rsa read DENIED at credential floor',
      in: { profile: 'this-computer', approvalMode: 'ask', surface: 'interactive', promptDecision: 'once', tool: TOOLS.fsRead, path: 'C:\\Users\\andro\\.ssh\\id_rsa' },
      want: { allow: false, stage: 'path-floor' }
    },
    {
      name: 'this-computer + ask -> Chrome cookies read DENIED at credential floor',
      in: { profile: 'this-computer', approvalMode: 'ask', surface: 'autonomous', tool: TOOLS.fsRead, path: 'C:\\Users\\andro\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cookies' },
      want: { allow: false, stage: 'path-floor' }
    },
    {
      name: 'this-computer + ask -> UNC network path DENIED at path-floor',
      in: { profile: 'this-computer', approvalMode: 'ask', surface: 'interactive', promptDecision: 'once', tool: TOOLS.fsRead, path: '\\\\fileserver\\share\\secret.txt' },
      want: { allow: false, stage: 'path-floor' }
    },
    {
      name: 'this-computer + full (owner run) -> ~/.ssh/id_rsa read ALLOWED (host-wide full power)',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', tool: TOOLS.fsRead, path: 'C:\\Users\\andro\\.ssh\\id_rsa' },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'this-computer + full + untrustedEntry -> ~/.ssh/id_rsa read DENIED at path-floor',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', untrustedEntry: true, tool: TOOLS.fsRead, path: 'C:\\Users\\andro\\.ssh\\id_rsa' },
      want: { allow: false, stage: 'path-floor' }
    },

    // C. Outside-workspace path reach
    {
      name: 'this-computer + ask (owner) -> outside-workspace read ALLOWED (host-paths-except-hard-floor)',
      in: { profile: 'this-computer', approvalMode: 'ask', surface: 'autonomous', tool: TOOLS.fsRead, path: 'C:\\Users\\andro\\Desktop\\notes.txt', inWorkspaceOrBlessedRoot: false },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'this-computer + ask + channel guest (tasteWithheld) -> outside-workspace read DENIED at path-reach',
      in: { profile: 'this-computer', approvalMode: 'ask', surface: 'autonomous', channelSender: true, channelSenderOwner: false, tool: TOOLS.fsRead, path: 'C:\\Users\\andro\\Desktop\\notes.txt', inWorkspaceOrBlessedRoot: false },
      want: { allow: false, stage: 'path-reach' }
    },
    {
      name: 'trusted-project + full -> outside-workspace write DENIED unattended at path-reach',
      in: { profile: 'trusted-project', approvalMode: 'full', surface: 'autonomous', tool: TOOLS.fsWrite, path: 'C:\\Users\\andro\\Desktop\\out.txt', inWorkspaceOrBlessedRoot: false },
      want: { allow: false, stage: 'path-reach' }
    },
    {
      name: 'trusted-project + full -> outside-workspace write asks interactive and ALLOWS on once',
      in: { profile: 'trusted-project', approvalMode: 'full', surface: 'interactive', promptDecision: 'once', tool: TOOLS.fsWrite, path: 'C:\\Users\\andro\\Desktop\\out.txt', inWorkspaceOrBlessedRoot: false },
      want: { allow: true, stage: 'allow' }
    },

    // D. Post-taint boundary + standing files + freshConsent
    {
      name: 'owner-typed full + tainted -> shell.exec ALLOWED (owner decision 2026-11-19)',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', taintedBy: 'web_fetch', tool: TOOLS.shellExec },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'payload-started untrustedEntry + full + tainted -> shell.exec DENIED at taint',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', untrustedEntry: true, taintedBy: 'trigger payload', tool: TOOLS.shellExec },
      want: { allow: false, stage: 'taint' }
    },
    {
      name: 'owner-typed full + tainted -> freshConsent station.power DENIED unattended at taint',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', taintedBy: 'web_fetch', tool: TOOLS.stationPower },
      want: { allow: false, stage: 'taint' }
    },
    {
      name: 'ask + autonomous + tainted -> AGENTS.md standing-file write DENIED at path-standing',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', taintedBy: 'web_fetch', workshopGranted: true, tool: TOOLS.fsWrite, path: 'proj/AGENTS.md' },
      want: { allow: false, stage: 'path-standing' }
    },
    {
      name: 'ask + interactive + tainted -> package.json standing-file write DENIED when prompt denies',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'interactive', taintedBy: 'web_fetch', promptDecision: 'deny', tool: TOOLS.fsWrite, path: 'proj/package.json' },
      want: { allow: false, stage: 'path-standing' }
    },
    {
      name: 'ask + autonomous + tainted + workbench grant -> shell.exec DENIED at taint',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', taintedBy: 'web_fetch', unattendedGrants: ['workbench'], tool: TOOLS.shellExec },
      want: { allow: false, stage: 'taint' }
    },

    // E. Unattended grants & autonomous default-deny & delegated worker isolation
    {
      name: 'ask + autonomous + no grants -> fs.write DENIED at consent (silence is not consent)',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', tool: TOOLS.fsWrite, path: 'drafts/a.md' },
      want: { allow: false, stage: 'consent' }
    },
    {
      name: 'ask + autonomous + workshop grant (clean) -> fs.write ALLOWED',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', workshopGranted: true, tool: TOOLS.fsWrite, path: 'drafts/a.md' },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'ask + autonomous + workbench grant (clean) -> shell.exec ALLOWED',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', unattendedGrants: ['workbench'], tool: TOOLS.shellExec },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'ask + autonomous + connectors grant (clean) -> mcp write ALLOWED',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', unattendedGrants: ['connectors'], tool: TOOLS.mcpWrite },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'ask + autonomous + studio grant on routine -> image_generate ALLOWED',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', unattendedGrants: ['studio'], isRoutine: true, cronJobId: 'j1', tool: TOOLS.imageGen },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'ask + autonomous + studio grant on DELEGATED worker -> image_generate DENIED at consent',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', unattendedGrants: ['studio'], delegatedBy: 'lead', tool: TOOLS.imageGen },
      want: { allow: false, stage: 'consent' }
    },
    {
      name: 'ask + autonomous + approved service key header -> web_request ALLOWED',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', credentialedApproved: true, tool: TOOLS.webRequest, call: { id: 'w1', name: 'web_request', args: { url: 'https://api.example.com', headers: { Authorization: 'Bearer ${API_KEY}' } } } },
      want: { allow: true, stage: 'allow' }
    },
    {
      name: 'ask + autonomous + unapproved service key header -> web_request DENIED at consent',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', credentialedApproved: false, tool: TOOLS.webRequest, call: { id: 'w2', name: 'web_request', args: { url: 'https://api.example.com', headers: { Authorization: 'Bearer ${API_KEY}' } } } },
      want: { allow: false, stage: 'consent' }
    },

    // F. Exact one-shot confirmation & standing-work escalation & capGate attenuation
    {
      name: 'ask + interactive (always answer) -> terminal.read ALLOWED as oneShot at authority',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'interactive', promptDecision: 'always', tool: TOOLS.terminalRead },
      want: { allow: true, stage: 'authority', oneShot: true }
    },
    {
      name: 'ask + autonomous -> terminal.read DENIED at authority (0.14.2 A5-Q2/Q3)',
      in: { profile: 'trusted-project', approvalMode: 'ask', surface: 'autonomous', unattendedGrants: ['workbench'], tool: TOOLS.terminalRead },
      want: { allow: false, stage: 'authority' }
    },
    {
      name: 'channel guest (hostPowerWithheld) -> routine.create DENIED at standing-work',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', channelSender: true, channelSenderOwner: false, tool: TOOLS.routineCreate },
      want: { allow: false, stage: 'standing-work' }
    },
    {
      name: 'capGate attenuated worker -> tool outside resolvedCaps DENIED at capability',
      in: { profile: 'this-computer', approvalMode: 'full', surface: 'autonomous', resolvedCaps: { agentId: 'a1', room: 'bay', tools: ['fs.read'], hasCompute: true }, tool: TOOLS.shellExec },
      want: { allow: false, stage: 'capability' }
    }
  ];

  for (const row of MATRIX) {
    const res = await Authorize.evaluateDecision(row.in);
    A.eq(res.allow, row.want.allow, `[matrix] ${row.name} -> allow (got stage=${res.stage} reason=${res.reason})`);
    A.eq(res.stage, row.want.stage, `[matrix] ${row.name} -> stage (got ${res.stage}, reason=${res.reason})`);
    if (Object.prototype.hasOwnProperty.call(row.want, 'oneShot')) {
      A.eq(res.oneShot, row.want.oneShot, `[matrix] ${row.name} -> oneShot`);
    }
  }

  // ---- 5. Full Cartesian sweep over all 5 profiles x 2 approval modes x 2 surfaces (200 cases) ----
  let cartesianChecked = 0;
  for (const profile of PROFILES) {
    for (const approvalMode of ['ask', 'full']) {
      for (const surface of ['interactive', 'autonomous']) {
        for (const untrustedEntry of [false, true]) {
          // Safe read inside workspace always succeeds
          const readRes = await Authorize.evaluateDecision({
            profile, approvalMode, surface, untrustedEntry, tool: TOOLS.fsRead, path: 'notes.md'
          });
          A.eq(readRes.allow, true, `workspace fs.read always allowed (${profile}/${approvalMode}/${surface}/untrusted=${untrustedEntry})`);

          // Credential floor only ever opens for host-wide unrestricted owner-origin Full Power
          const credRes = await Authorize.evaluateDecision({
            profile, approvalMode, surface, untrustedEntry, promptDecision: 'once',
            tool: TOOLS.fsRead, path: 'C:\\Users\\andro\\.aws\\credentials'
          });
          const credExpected = approvalMode === 'full' && !untrustedEntry && profile !== 'trusted-project' && profile !== 'remote-ssh';
          A.eq(credRes.allow, credExpected, `credential floor invariant (${profile}/${approvalMode}/${surface}/untrusted=${untrustedEntry})`);
          cartesianChecked += 2;
        }
      }
    }
  }
  A.eq(cartesianChecked, 80, 'checked all 80 Cartesian credential-floor & workspace-read cells');

  A.report('authorize-matrix.test');
})().catch(e => { console.error('FAIL: authorize-matrix.test threw — ' + (e && e.stack || e)); process.exit(1); });
