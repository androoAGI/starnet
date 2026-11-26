'use strict';
const { readSidecarSource } = require('./helpers/source');
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const Profiles = require('../sidecar/execution-profiles.js');

A.eq(Profiles.IDS.join(','), 'safe-cell,remote-ssh,trusted-project,this-computer', 'the four selectable execution profiles are stable');
A.eq(Profiles.normalizeId(null, { backendId: 'docker', approvalMode: 'ask' }), 'station-gear', 'legacy Docker roster preserves its placed-gear capability envelope');
A.eq(Profiles.normalizeId(null, { backendId: 'local', approvalMode: 'ask' }), 'station-gear', 'legacy local ASK preserves its placed-gear capability envelope');
A.eq(Profiles.normalizeId(null, { backendId: 'local', approvalMode: 'full' }), 'station-gear', 'legacy Full Access preserves its stored profile id while central authority widens the run');
A.eq(Profiles.normalizeId('garbage', { backendId: 'local', approvalMode: 'ask' }), 'station-gear', 'unknown profile fails to the compatibility envelope');
const legacy = Profiles.resolve('station-gear', { backendId: 'docker', approvalMode: 'full' });
A.eq(legacy.requestedBackend, 'docker', 'legacy profile follows the backend already in use');
A.eq(legacy.capabilityObjects.length, 0, 'legacy profile does not add capabilities');

const safe = Profiles.resolve('safe-cell', { backendId: 'local', approvalMode: 'full' });
A.eq(safe.requestedBackend, 'docker', 'Safe Cell requests Docker');
A.eq(safe.effectiveBackend, 'local', 'effective backend is reported independently');
A.eq(safe.backendMatched, false, 'backend mismatch is explicit, never fake isolation');
A.eq(safe.approvalMode, 'full', 'approval posture is independent of the profile');
A.eq(safe.physicalDesktop, 'never', 'Safe Cell never claims physical desktop control');
A.ok(safe.capabilityObjects.includes('cabinet') && safe.capabilityObjects.includes('workbench'), 'Safe Cell advertises files + terminal');
A.eq(safe.connectors, false, 'Safe Cell does not silently project host connectors');

const remote = Profiles.resolve('remote-ssh', { backendId: 'ssh', approvalMode: 'ask' });
A.eq(remote.requestedBackend, 'ssh', 'Remote SSH requests the SSH environment');
A.eq(remote.backendMatched, true, 'Remote SSH reports a real routed backend match');
A.eq(remote.filesystemScope, 'agent-workspace', 'Remote SSH does not widen host filesystem authority');
A.eq(remote.physicalDesktop, 'never', 'Remote SSH never implies physical desktop control');
A.ok(remote.capabilityObjects.includes('cabinet') && remote.capabilityObjects.includes('workbench'), 'Remote SSH projects files and terminal tools');

const trusted = Profiles.resolve('trusted-project', { backendId: 'local', approvalMode: 'ask' });
A.eq(trusted.backendMatched, true, 'Trusted Project matches the local backend');
A.eq(trusted.filesystemScope, 'agent-workspace-and-approved-projects', 'Trusted Project names its bounded host scope');
A.ok(trusted.capabilityObjects.includes('cabinet') && trusted.capabilityObjects.includes('workbench') && trusted.connectors, 'Trusted Project actually requests files, workbench and connectors');
A.eq(trusted.physicalDesktopGranted, false, 'a trusted profile does not manufacture the desktop lease');

const host = Profiles.resolve('this-computer', { backendId: 'local', approvalMode: 'ask', physicalDesktopLease: false });
A.eq(host.filesystemScope, 'host-paths-except-hard-floor', 'This Computer widens host paths explicitly');
A.eq(host.approvalMode, 'ask', 'This Computer can still ask before risky calls');
A.eq(host.physicalDesktop, 'full-power-or-lease', 'This Computer reports the Full Power or paired-owner desktop routes');
A.eq(host.physicalDesktopGranted, false, 'profile choice alone does not grant that lease');

const src = readSidecarSource();
A.ok(/executionProfile\.capabilityObjects[\s\S]{0,180}stationWithObject/.test(src), 'run projection materializes profile capability objects');
A.ok(/executionProfile\.connectors[\s\S]{0,120}stationWithConnectors/.test(src), 'trusted profiles materialize connector projection');
// integration audit 2026-11-24, item 3: never for a run a group or a non-owner channel sender started (the reach is the owner's)
A.ok(/fullAccess: unrestrictedHostNow\(\) \|\| \(!tasteWithheld && reachProfileNow\(\)\.filesystemScope === 'host-paths-except-hard-floor'\),/.test(src), 'This Computer reaches the path-trust authority seam, except on a group or non-owner channel run (test/group-guest-reach.http.test.js)');
A.ok(/const fullPowerNow = \(\) => stationBypassNow\(\) \|\| agentFullAccessNow\(\)/.test(src), 'one central predicate composes every Full Power scope');
// THE REACH FENCE (2026-11-08) + REMOTE SSH (2026-10-19), stacked in the 0.15.2 candidate: host reach is the one predicate
// through the profile's fence, and a REMOTE SSH agent's Full Power is never authority over THIS computer
A.ok(/const unrestrictedHostNow = \(\) => executionProfiles\.reachesWholeHost\(reachProfileNow\(\), fullPowerNow\(\)\) && !remoteMachineNow\(\)/.test(src), 'host-wide reach = Full Power through the reach fence, never for a REMOTE SSH agent');
// integration audit 2026-11-24, item 1: the fence is the run's start-of-run snapshot, except that a run which started
// fenced follows the one move the Commander makes by turning Full Access on (test/fullaccess-midrun-reach.http.test.js)
A.ok(/const reachProfileNow = \(\) => \{\s*if \(!reachFenced \|\| !agentFullAccessNow\(\)\) return executionProfile;\s*const now = agentExecutionProfileNow\(\);\s*return now\.id === 'this-computer' \? now : executionProfile;\s*\};/.test(src), 'a fenced run follows a Full Access raise to THIS COMPUTER and nothing else: never an unfenced run, never without Full Access, never another reach');
// final review #1: an owner's DM is card-free only through what the desk bound (Full Power's approval half), fenced or remote
A.ok(/bypass: \(\) => fullPowerNow\(\), unrestrictedHost: \(\) => unrestrictedHostNow\(\) && !untrustedEntryRun, hardline: hardlineFloor,/.test(src), 'the consent broker never asks under Full Power, fenced or remote, and only a whole-host run on the agent\'s own job skips the hardline (a run that outside content started never does: test/payload-run-protected-floor.e2e.test.js)');
A.ok(/fullAccess: \(\) => agentFullAccessNow\(\) && !remoteMachineNow\(\), hostFenced: reachFenced,/.test(src), 'the run authority learns the fence, and a REMOTE SSH agent lends this computer nothing');
A.ok(/forceLocalForAgent: \(agentId\) => \{[\s\S]{0,160}executionProfile === 'remote-ssh'\) return false/.test(src), 'the router never forces a REMOTE SSH agent onto this computer');
A.ok(/runInputContext\(accessSurface, isTask, remoteDesktopAuthorized, unrestrictedHostNow\(\), remoteFullPowerNow\(\)\)/.test(src), 'the remote-only Full Power flag reaches the tool context');
A.ok(Profiles.reachesWholeHost('remote-ssh', true) === false && Profiles.reachesWholeHost('this-computer', true) === true && Profiles.reachesWholeHost('trusted-project', true) === false, 'reachesWholeHost: only an unfenced, local reach under Full Power is the whole host');
A.ok(/const stationBypassNow = \(\) => !hostPowerWithheld && \(FULL_ACCESS \|\| masterBypassOn\(\)\)/.test(src), 'the station scopes (env + master bypass) are one withheld-aware predicate');
A.ok(/Object\.keys\(CAP_REGISTRY\)[\s\S]{0,120}stationWithObject/.test(src), 'Full Power materializes every available built-in capability family');
A.ok(/exact: '\/api\/execution-profiles'/.test(src), 'backend exposes the authoritative profile/runtime catalog');
A.ok(!/executionProfile\.physicalDesktopGranted[^\n]+remoteDesktopAuthorized\s*=/.test(src), 'profile data never mints the desktop lease');

A.report('execution-profiles.test');
