'use strict';
/* node test/scripts-cli.test.js — unit + subprocess contract tests for scripts/cli.mjs. */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const A = require('./_assert.js');

const ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(ROOT, 'scripts', 'cli.mjs');

function makeBufferStream() {
  let buf = '';
  return {
    write(chunk) { buf += String(chunk); return true; },
    toString() { return buf; }
  };
}

function runSubprocess(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true
  });
}

(async () => {
  const cli = await import(pathToFileURL(CLI_PATH).href);
  A.eq(typeof cli.COMMANDS, 'object', 'exports COMMANDS registry');
  A.eq(typeof cli.resolveCommand, 'function', 'exports resolveCommand');
  A.eq(typeof cli.formatHelp, 'function', 'exports formatHelp');
  A.eq(typeof cli.runCli, 'function', 'exports runCli');

  const expectedGroups = ['qa', 'eval', 'release', 'website', 'desktop', 'dev'];
  const actualGroups = Object.keys(cli.COMMANDS);
  for (const g of expectedGroups) {
    A.ok(actualGroups.includes(g), `COMMANDS contains group "${g}"`);
  }

  // Every registered script path must exist on disk and resolve cleanly.
  let totalCommands = 0;
  for (const [group, spec] of Object.entries(cli.COMMANDS)) {
    const names = Object.keys(spec.commands);
    A.ok(names.length > 0, `group "${group}" registers at least one command`);
    for (const name of names) {
      totalCommands += 1;
      const entry = spec.commands[name];
      const abs = path.resolve(ROOT, entry.script);
      A.ok(fs.existsSync(abs), `${group} ${name} target exists on disk (${entry.script})`);
      const r = cli.resolveCommand([group, name, '--dry-run']);
      A.eq(r.kind, 'run', `${group} ${name} resolves to run`);
      A.eq(r.dryRun, true, `${group} ${name} dryRun flag set`);
      A.eq(r.script, entry.script, `${group} ${name} script matches registry`);
      A.eq(r.absPath, abs, `${group} ${name} absPath resolves to repo file`);
    }
  }
  A.ok(totalCommands >= 40, `registry exposes comprehensive operational scripts (${totalCommands})`);

  // formatHelp() global & per-group + invalid group error
  const globalHelp = cli.formatHelp();
  A.ok(globalHelp.includes('Usage:'), 'global help includes Usage header');
  for (const g of expectedGroups) {
    A.ok(globalHelp.includes(g), `global help mentions group "${g}"`);
    const groupHelp = cli.formatHelp(g);
    A.ok(groupHelp.includes(`node scripts/cli.mjs ${g} <command>`), `${g} help includes group usage`);
  }
  A.throws(() => cli.formatHelp('does-not-exist'), 'formatHelp rejects unknown group');

  // --help and empty args
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['--help'], { stdout: out, stderr: err });
    A.eq(code, 0, '--help exits 0');
    A.eq(err.toString(), '', '--help produces no stderr');
    A.ok(out.toString().includes('Usage:'), '--help prints usage');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli([], { stdout: out, stderr: err });
    A.eq(code, 0, 'empty argv exits 0 with help');
    A.ok(out.toString().includes('Groups:'), 'empty argv prints groups');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['qa', '--help'], { stdout: out, stderr: err });
    A.eq(code, 0, 'qa --help exits 0');
    A.eq(err.toString(), '', 'qa --help produces no stderr');
    A.ok(out.toString().includes('scripts/qa/ready.mjs'), 'qa --help lists qa commands');
  }

  // --list
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['--list'], { stdout: out, stderr: err });
    A.eq(code, 0, '--list exits 0');
    A.eq(err.toString(), '', '--list produces no stderr');
    const lines = out.toString().trim().split(/\r?\n/);
    A.eq(lines.length, totalCommands, '--list prints one line per registered command');
    A.ok(lines.some(l => l.includes('qa claims -> scripts/qa/product-perfect/claims.mjs')), '--list includes qa claims');
  }

  // --json (standalone, --list --json, group --json)
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['--json'], { stdout: out, stderr: err });
    A.eq(code, 0, '--json exits 0');
    A.eq(err.toString(), '', '--json produces no stderr');
    const parsed = JSON.parse(out.toString());
    A.eq(Object.keys(parsed.groups).sort(), [...expectedGroups].sort(), '--json contains all groups');
    A.eq(parsed.groups.eval.commands.contract.defaultArgs, ['contract'], '--json preserves defaultArgs');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['website', '--json'], { stdout: out, stderr: err });
    A.eq(code, 0, 'website --json exits 0');
    const parsed = JSON.parse(out.toString());
    A.eq(parsed.group, 'website', 'group --json identifies group');
    A.eq(parsed.commands['stage-check'].defaultArgs, ['--check'], 'group --json includes stage-check defaults');
  }

  // --dry-run resolution + argument forwarding (leading, trailing, defaultArgs, -- passthrough)
  {
    let spawned = false;
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['--dry-run', 'qa', 'ready', '--strict', '--foo=bar'], {
      stdout: out,
      stderr: err,
      spawn: () => { spawned = true; return { status: 0 }; }
    });
    A.eq(code, 0, 'leading --dry-run exits 0');
    A.eq(spawned, false, '--dry-run never spawns target script');
    A.eq(err.toString(), '', '--dry-run produces no stderr');
    A.eq(out.toString().trim(), '[dry-run] node scripts/qa/ready.mjs --strict --foo=bar', 'leading --dry-run formats resolved command');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['--json', '--dry-run', 'eval', 'contract', '--verbose'], { stdout: out, stderr: err });
    A.eq(code, 0, '--json --dry-run exits 0');
    const parsed = JSON.parse(out.toString());
    A.eq(parsed.dryRun, true, 'json dry-run flag is true');
    A.eq(parsed.script, 'scripts/eval/runner.mjs', 'json dry-run resolves runner script');
    A.eq(parsed.args, ['contract', '--verbose'], 'defaultArgs precede forwarded args');
  }
  {
    const r = cli.resolveCommand(['release', 'ritual', '--dry-run', '--', '--dry-run', '--force']);
    A.eq(r.kind, 'run', 'passthrough after -- resolves cleanly');
    A.eq(r.dryRun, true, 'CLI --dry-run before -- sets dryRun');
    A.eq(r.args, ['--dry-run', '--force'], 'args after -- are forwarded verbatim including --dry-run');
  }
  {
    const r = cli.resolveCommand(['qa', 'claims', '--json', '--dry-run']);
    A.eq(r.kind, 'run', 'script-level --json after command is forwarded');
    A.eq(r.dryRun, true, 'trailing --dry-run sets dryRun');
    A.eq(r.args, ['--json'], 'script-level --json preserved in forwarded args');
  }

  // Mocked spawn execution path
  {
    let call = null;
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['website', 'stage-check', '--extra'], {
      stdout: out,
      stderr: err,
      spawn: (bin, args, opts) => { call = { bin, args, opts }; return { status: 0 }; }
    });
    A.eq(code, 0, 'spawn returns child status');
    A.eq(call.bin, process.execPath, 'spawns current node executable');
    A.eq(call.args, [path.resolve(ROOT, 'scripts/stage-website-deploy.mjs'), '--check', '--extra'], 'passes absPath + defaultArgs + user args');
    A.eq(call.opts.stdio, 'inherit', 'inherits stdio for interactive output');
  }

  // Error handling: unknown group, missing command, unknown command, unknown flag, missing file
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['nonexistent', 'cmd'], { stdout: out, stderr: err });
    A.ok(code !== 0, 'unknown group exits non-zero');
    A.ok(err.toString().includes('Unknown group "nonexistent"'), 'unknown group prints clear error');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['nonexistent', '--help'], { stdout: out, stderr: err });
    A.ok(code !== 0, 'unknown group --help exits non-zero');
    A.ok(err.toString().includes('Unknown group "nonexistent"'), 'unknown group --help prints clear error');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['qa'], { stdout: out, stderr: err });
    A.ok(code !== 0, 'missing command exits non-zero');
    A.ok(err.toString().includes('Missing command for group "qa"'), 'missing command prints clear error');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['qa', 'definitely-not-a-command'], { stdout: out, stderr: err });
    A.ok(code !== 0, 'unknown command exits non-zero');
    A.ok(err.toString().includes('Unknown command "definitely-not-a-command" in group "qa"'), 'unknown command prints clear error');
  }
  {
    const out = makeBufferStream(), err = makeBufferStream();
    const code = cli.runCli(['--bogus-flag'], { stdout: out, stderr: err });
    A.ok(code !== 0, 'unknown leading flag exits non-zero');
    A.ok(err.toString().includes('Unknown option "--bogus-flag"'), 'unknown leading flag prints clear error');
  }
  {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scripts-cli-missing-'));
    try {
      const out = makeBufferStream(), err = makeBufferStream();
      const code = cli.runCli(['qa', 'ready', '--dry-run'], { stdout: out, stderr: err, repoRoot: emptyDir });
      A.ok(code !== 0, 'missing script on disk exits non-zero');
      A.ok(err.toString().includes('does not exist on disk'), 'missing script error explains missing file');
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  }

  // Real subprocess smoke checks (entrypoint wiring)
  {
    const res = runSubprocess(['--list']);
    A.eq(res.status, 0, 'subprocess --list exits 0');
    A.ok(res.stdout.includes('qa ready -> scripts/qa/ready.mjs'), 'subprocess --list prints qa ready');
  }
  {
    const res = runSubprocess(['--json']);
    A.eq(res.status, 0, 'subprocess --json exits 0');
    const parsed = JSON.parse(res.stdout);
    A.ok(Boolean(parsed.groups && parsed.groups.desktop), 'subprocess --json outputs valid catalog');
  }
  {
    const res = runSubprocess(['desktop', '--help']);
    A.eq(res.status, 0, 'subprocess desktop --help exits 0');
    A.ok(res.stdout.includes('prepare-node'), 'subprocess desktop --help lists desktop commands');
  }
  {
    const res = runSubprocess(['dev', 'test-rules', '--dry-run', '--verbose']);
    A.eq(res.status, 0, 'subprocess --dry-run exits 0');
    A.eq(res.stdout.trim(), '[dry-run] node scripts/test-rules.mjs --verbose', 'subprocess --dry-run forwards args');
  }
  {
    const res = runSubprocess(['unknown-group', 'foo']);
    A.ok(res.status !== 0, 'subprocess unknown group exits non-zero');
    A.ok(res.stderr.includes('Unknown group "unknown-group"'), 'subprocess unknown group writes stderr');
  }

  A.report('scripts-cli.test');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
