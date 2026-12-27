#!/usr/bin/env node
// Unified operational CLI dispatcher for StarNet repository scripts.
// Usage:
//   node scripts/cli.mjs <group> <command> [...args]
//   node scripts/cli.mjs --list
//   node scripts/cli.mjs --help
//   node scripts/cli.mjs <group> --help
//   node scripts/cli.mjs --json
//   node scripts/cli.mjs --dry-run <group> <command> [...args]

import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..');

function cmd(script, description, defaultArgs = []) {
  return Object.freeze({
    script,
    description,
    defaultArgs: Object.freeze([...defaultArgs])
  });
}

function groupDef(description, commands) {
  return Object.freeze({
    description,
    commands: Object.freeze(commands)
  });
}

export const COMMANDS = Object.freeze({
  qa: groupDef('Quality assurance, journeys, health checks, and advertised-claims authority', {
    ready: cmd('scripts/qa/ready.mjs', 'Station readiness check'),
    ledger: cmd('scripts/qa/ledger.mjs', 'Inspect QA ledger'),
    reconcile: cmd('scripts/qa/ledger-reconcile.mjs', 'Reconcile QA ledger against live repo state'),
    bugs: cmd('scripts/qa/bugs.mjs', 'List, create, index, or validate QA bug records'),
    journeys: cmd('scripts/qa/journeys.mjs', 'Run QA user journeys'),
    saboteur: cmd('scripts/qa/saboteur.mjs', 'Adversarial fault-injection QA probe'),
    atlas: cmd('scripts/qa/cartographer.mjs', 'Station surface atlas sweep and status'),
    guardian: cmd('scripts/qa/guardian.mjs', 'Continuous QA guardian runner'),
    closer: cmd('scripts/qa/closer.mjs', 'QA closer checklist and verification'),
    janitor: cmd('scripts/qa/janitor.mjs', 'QA workspace and artifact janitor'),
    sweep: cmd('scripts/qa/evidence-sweep.mjs', 'Sweep QA evidence directories'),
    claims: cmd('scripts/qa/product-perfect/claims.mjs', 'Verify advertised-claims authority ledger'),
    'product-perfect': cmd('scripts/qa/product-perfect.mjs', 'Run product-perfect verification gates'),
    'smoke-installed': cmd('scripts/qa/installed-smoke.mjs', 'Installed desktop smoke check'),
    'input-isolation': cmd('scripts/qa/input-isolation-smoke.mjs', 'Input isolation smoke check'),
    'window-leaks': cmd('scripts/qa/window-leaks.mjs', 'Window leak check'),
    'packaged-lifecycle': cmd('scripts/qa/packaged-lifecycle.mjs', 'Packaged app lifecycle verification'),
    soak: cmd('scripts/qa/soak.mjs', 'Long-running station soak test'),
    model: cmd('scripts/qa/model-conformance.mjs', 'Model conformance check'),
    beginner: cmd('scripts/qa/beginner-run.mjs', 'Beginner onboarding run check'),
    audit: cmd('scripts/audit.mjs', 'UI and station audit'),
    longhaul: cmd('scripts/longhaul-audit.mjs', 'Longhaul scale audit'),
    dogfood: cmd('scripts/dogfood.mjs', 'Dogfood verification suite'),
    golden: cmd('scripts/golden.mjs', 'Golden snapshot verification')
  }),
  eval: groupDef('Agent quality, parity, fault packs, skills, and recommendation evaluations', {
    run: cmd('scripts/eval/runner.mjs', 'Run agent-quality evaluation suite', ['run']),
    contract: cmd('scripts/eval/runner.mjs', 'Run eval contract checks', ['contract']),
    fault: cmd('scripts/eval/runner.mjs', 'Run fault-injection eval pack', ['fault']),
    compare: cmd('scripts/eval/runner.mjs', 'Compare baseline vs candidate parity', ['compare']),
    baseline: cmd('scripts/eval/runner.mjs', 'Record eval baseline', ['baseline']),
    'parity-offline': cmd('scripts/eval/adapters/parity-offline.mjs', 'Offline parity evaluation adapter'),
    gate: cmd('scripts/eval/write-gate-receipt.mjs', 'Write signed eval gate receipt'),
    skills: cmd('scripts/eval/skills.mjs', 'Evaluate bundled skill catalog'),
    recommendations: cmd('scripts/recommendation-replay.mjs', 'Replay recommendation quality suite'),
    'model-intents': cmd('scripts/model-system-intent-eval.mjs', 'Evaluate model system-intent adherence'),
    personality: cmd('scripts/personality-eval.mjs', 'Opt-in real-model personality evaluation')
  }),
  release: groupDef('Release engineering, preflight, signing, cut, upgrade, and recovery', {
    preflight: cmd('scripts/release-preflight.mjs', 'Pre-release checklist and gate verification'),
    ritual: cmd('scripts/release-ritual.mjs', 'Run full release ritual'),
    bump: cmd('scripts/release-bump.mjs', 'Bump version across manifests'),
    cut: cmd('scripts/release-cut.mjs', 'Cut a release candidate'),
    'assemble-manifest': cmd('scripts/release-assemble-manifest.mjs', 'Assemble updater release manifest'),
    'promotion-gate': cmd('scripts/release-promotion-gate.mjs', 'Evaluate release promotion gate'),
    'verify-host': cmd('scripts/verify-update-host.mjs', 'Verify update host endpoints and signatures'),
    'verify-sig': cmd('scripts/minisign-verify.mjs', 'Verify minisign release signatures'),
    canary: cmd('scripts/update-canary.mjs', 'Run update canary check'),
    'upgrade-gate': cmd('scripts/upgrade-gate.mjs', 'Run upgrade continuity gate'),
    'scan-secrets': cmd('scripts/scan-history-secrets.mjs', 'Scan git history for leaked secrets'),
    'lint-secrets': cmd('scripts/lint-evidence-secrets.mjs', 'Lint evidence files for secrets'),
    recovery: cmd('scripts/station-recovery.mjs', 'Backup, inspect, or restore station state'),
    'dr-rehearsal': cmd('scripts/disaster-recovery-rehearsal.mjs', 'Run disaster recovery rehearsal'),
    'certify-providers': cmd('scripts/provider-certify.mjs', 'Certify provider integrations')
  }),
  website: groupDef('Website deployment staging, frontend mirror sync, and catalog builders', {
    stage: cmd('scripts/stage-website-deploy.mjs', 'Stage website deployment bundle'),
    'stage-check': cmd('scripts/stage-website-deploy.mjs', 'Verify website deployment staging', ['--check']),
    sync: cmd('scripts/sync-website-app.mjs', 'Sync frontend app mirror to website/app'),
    shell: cmd('scripts/website-shell.mjs', 'Build or check website shell assets'),
    'build-maps': cmd('scripts/build-map-catalog.mjs', 'Build website map catalog'),
    'build-skills': cmd('scripts/build-skill-catalog.mjs', 'Build website skill catalog')
  }),
  desktop: groupDef('Tauri desktop runtime preparation and asset staging', {
    'prepare-node': cmd('scripts/prepare-node.mjs', 'Prepare bundled Node runtime for desktop app'),
    'stage-frontend': cmd('scripts/stage-frontend-dist.mjs', 'Stage frontend dist for Tauri bundle'),
    'stage-voice': cmd('scripts/stage-voice-deps.mjs', 'Stage voice dependencies for desktop bundle'),
    'stage-google': cmd('scripts/stage-google-client.mjs', 'Stage Google client integration assets')
  }),
  dev: groupDef('Developer test runners, visual audit captures, and performance probes', {
    'test-fast': cmd('scripts/run-fast-tests.mjs', 'Run fast unit test suite'),
    'test-list': cmd('scripts/run-test-list.mjs', 'Run a specific test list file'),
    'test-rules': cmd('scripts/test-rules.mjs', 'Run repository rule checks'),
    'tests-for-changes': cmd('scripts/tests-for-changes.mjs', 'Select tests affected by current git diff'),
    shoot: cmd('scripts/shoot.mjs', 'Capture station screenshots'),
    uishoot: cmd('scripts/uishoot.mjs', 'Capture UI visual audit screenshots'),
    uiplay: cmd('scripts/uiplay.mjs', 'Interactive UI playthrough auditor'),
    'perf-idle': cmd('scripts/perf-idle.mjs', 'Measure idle station performance'),
    'perf-comms-drag': cmd('scripts/perf-comms-drag.mjs', 'Measure COMMS seam drag FPS'),
    'perf-window-open': cmd('scripts/perf-window-open.mjs', 'Measure station window open latency'),
    'perf-build-place': cmd('scripts/perf-build-place.mjs', 'Measure build-mode placement cost'),
    'serve-ui-only': cmd('scripts/serve-ui-only.js', 'Static UI-only server (not for live app proof)')
  })
});

export function formatHelp(group = null) {
  if (group !== null && group !== undefined) {
    const spec = COMMANDS[group];
    if (!spec) {
      throw new RangeError(`Unknown group "${group}". Available groups: ${Object.keys(COMMANDS).join(', ')}`);
    }
    const lines = [
      `Usage: node scripts/cli.mjs ${group} <command> [...args]`,
      '',
      `${group} — ${spec.description}`,
      '',
      'Commands:'
    ];
    const names = Object.keys(spec.commands);
    const width = Math.max(...names.map(n => n.length), 8);
    for (const name of names) {
      const entry = spec.commands[name];
      const suffix = entry.defaultArgs.length ? ` (default args: ${entry.defaultArgs.join(' ')})` : '';
      lines.push(`  ${name.padEnd(width)}  ${entry.description} [${entry.script}]${suffix}`);
    }
    lines.push('', 'Options:', '  --dry-run  Print the resolved command and arguments without executing');
    return lines.join('\n');
  }

  const lines = [
    'Usage:',
    '  node scripts/cli.mjs <group> <command> [...args]',
    '  node scripts/cli.mjs --list',
    '  node scripts/cli.mjs --help',
    '  node scripts/cli.mjs <group> --help',
    '  node scripts/cli.mjs --json',
    '  node scripts/cli.mjs --dry-run <group> <command> [...args]',
    '',
    'Groups:'
  ];
  const groups = Object.keys(COMMANDS);
  const width = Math.max(...groups.map(g => g.length), 8);
  for (const g of groups) {
    const count = Object.keys(COMMANDS[g].commands).length;
    lines.push(`  ${g.padEnd(width)}  ${COMMANDS[g].description} (${count} commands)`);
  }
  lines.push(
    '',
    'Options:',
    '  -h, --help     Show help (global or for a specific <group>)',
    '  --list         List all registered groups and commands',
    '  --json         Emit command registry (or --dry-run plan) as JSON',
    '  --dry-run      Resolve and print target command without executing it',
    '  --             Forward all remaining arguments verbatim to the target script'
  );
  return lines.join('\n');
}

function buildCatalog(group = null) {
  const groups = group ? [group] : Object.keys(COMMANDS);
  const out = {};
  for (const g of groups) {
    const spec = COMMANDS[g];
    const cmds = {};
    for (const [name, entry] of Object.entries(spec.commands)) {
      cmds[name] = {
        script: entry.script,
        description: entry.description,
        defaultArgs: [...entry.defaultArgs]
      };
    }
    out[g] = { description: spec.description, commands: cmds };
  }
  return group ? { group, ...out[group] } : { groups: out };
}

function formatList(group = null) {
  const groups = group ? [group] : Object.keys(COMMANDS);
  const lines = [];
  for (const g of groups) {
    const spec = COMMANDS[g];
    for (const [name, entry] of Object.entries(spec.commands)) {
      lines.push(`${g} ${name} -> ${entry.script}${entry.defaultArgs.length ? ' ' + entry.defaultArgs.join(' ') : ''}`);
    }
  }
  return lines.join('\n');
}

export function resolveCommand(argv = [], options = {}) {
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : REPO_ROOT;
  const raw = Array.isArray(argv) ? argv.map(String) : [];

  const sepIdx = raw.indexOf('--');
  const head = sepIdx >= 0 ? raw.slice(0, sepIdx) : raw;
  const tail = sepIdx >= 0 ? raw.slice(sepIdx + 1) : [];

  let help = false;
  let list = false;
  let json = false;
  let dryRun = false;
  let group = null;
  let command = null;
  const forwarded = [];

  for (let i = 0; i < head.length; i += 1) {
    const token = head[i];
    if (group === null) {
      if (token === '--help' || token === '-h') { help = true; continue; }
      if (token === '--list') { list = true; continue; }
      if (token === '--json') { json = true; continue; }
      if (token === '--dry-run') { dryRun = true; continue; }
      if (token.startsWith('-')) {
        return {
          kind: 'error',
          code: 'UNKNOWN_FLAG',
          message: `Unknown option "${token}". Run "node scripts/cli.mjs --help" for usage.`,
          exitCode: 1
        };
      }
      group = token;
      continue;
    }

    if (command === null) {
      if (token === '--help' || token === '-h') { help = true; continue; }
      if (token === '--list') { list = true; continue; }
      if (token === '--json') { json = true; continue; }
      if (token === '--dry-run') { dryRun = true; continue; }
      if (token.startsWith('-')) {
        return {
          kind: 'error',
          code: 'UNKNOWN_FLAG',
          message: `Unknown option "${token}" for group "${group}". Run "node scripts/cli.mjs ${group} --help" for usage.`,
          group,
          exitCode: 1
        };
      }
      command = token;
      continue;
    }

    if (token === '--dry-run') {
      dryRun = true;
      continue;
    }
    forwarded.push(token);
  }
  forwarded.push(...tail);

  if (group === null) {
    if (list || json) return { kind: 'list', group: null, json, exitCode: 0 };
    return { kind: 'help', group: null, exitCode: 0 };
  }

  const groupSpec = COMMANDS[group];
  if (!groupSpec) {
    return {
      kind: 'error',
      code: 'UNKNOWN_GROUP',
      group,
      message: `Unknown group "${group}". Available groups: ${Object.keys(COMMANDS).join(', ')}`,
      exitCode: 1
    };
  }

  if (command === null) {
    if (help) return { kind: 'help', group, exitCode: 0 };
    if (list || json) return { kind: 'list', group, json, exitCode: 0 };
    return {
      kind: 'error',
      code: 'MISSING_COMMAND',
      group,
      message: `Missing command for group "${group}". Available commands: ${Object.keys(groupSpec.commands).join(', ')}`,
      exitCode: 1
    };
  }

  const entry = groupSpec.commands[command];
  if (!entry) {
    return {
      kind: 'error',
      code: 'UNKNOWN_COMMAND',
      group,
      command,
      message: `Unknown command "${command}" in group "${group}". Available commands: ${Object.keys(groupSpec.commands).join(', ')}`,
      exitCode: 1
    };
  }

  const absPath = resolve(repoRoot, entry.script);
  if (!existsSync(absPath)) {
    return {
      kind: 'error',
      code: 'MISSING_SCRIPT',
      group,
      command,
      script: entry.script,
      absPath,
      message: `Registered script does not exist on disk: ${entry.script}`,
      exitCode: 1
    };
  }

  const args = [...entry.defaultArgs, ...forwarded];
  return {
    kind: 'run',
    group,
    command,
    description: entry.description,
    script: entry.script,
    absPath,
    runtime: process.execPath,
    args,
    dryRun,
    json,
    exitCode: 0
  };
}

export function runCli(argv = [], options = {}) {
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  const spawn = options.spawn || spawnSync;
  const resolved = resolveCommand(argv, options);

  if (resolved.kind === 'error') {
    stderr.write(`Error: ${resolved.message}\n`);
    return resolved.exitCode;
  }

  if (resolved.kind === 'help') {
    stdout.write(formatHelp(resolved.group) + '\n');
    return 0;
  }

  if (resolved.kind === 'list') {
    if (resolved.json) {
      stdout.write(JSON.stringify(buildCatalog(resolved.group), null, 2) + '\n');
    } else {
      stdout.write(formatList(resolved.group) + '\n');
    }
    return 0;
  }

  if (resolved.dryRun) {
    if (resolved.json) {
      stdout.write(JSON.stringify({
        dryRun: true,
        group: resolved.group,
        command: resolved.command,
        runtime: resolved.runtime,
        script: resolved.script,
        absPath: resolved.absPath,
        args: resolved.args
      }, null, 2) + '\n');
    } else {
      const renderedArgs = resolved.args.length ? ' ' + resolved.args.join(' ') : '';
      stdout.write(`[dry-run] node ${resolved.script}${renderedArgs}\n`);
    }
    return 0;
  }

  const result = spawn(resolved.runtime, [resolved.absPath, ...resolved.args], {
    cwd: options.repoRoot ? resolve(options.repoRoot) : REPO_ROOT,
    stdio: 'inherit'
  });
  if (result.error) {
    stderr.write(`Error: failed to spawn ${resolved.script}: ${result.error.message}\n`);
    return 1;
  }
  return typeof result.status === 'number' ? result.status : 1;
}

const INVOKED_DIRECTLY = (() => {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (INVOKED_DIRECTLY) {
  process.exit(runCli(process.argv.slice(2)));
}
