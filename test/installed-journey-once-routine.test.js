/* node test/installed-journey-once-routine.test.js
   Locks the judging core of the Operation 1.0 installed journey (scripts/qa/installed-journey-once-routine.mjs,
   qa/bugs c2a6c3c8) with fakes: no app, no browser, no installer. Proves:
     - PASS needs exactly one routine in all three reads (the AUTOMATION list, GET /api/cron, cron.jobs.json) with the
       requested settings, and the kept routine must be the one the station saved before its reply was lost
     - the customer's symptom (a routine missing after the reopen) is a FAIL, in whichever read it is missing from
     - a duplicate (the retry made a second routine) is a FAIL
     - a routine kept with other settings (another time, another agent, paused, not starting its line) is a FAIL
     - INVALID, never PASS or FAIL, when the input was not delivered: the reply was not dropped, the station had not
       saved before the loss, or the app was not restarted
     - an installed run also fails on a wrong installer hash, an invalid installer signature or a wrong / dirty running build
     - a signature or a build identity that could not be READ is INVALID with the read named, never a FAIL of the build
       (run 46947247717: Windows PowerShell could not load its Security module under the step's PowerShell 7 module
       path, the read came back empty with exit 0 and was counted as a failed signature); a driver that stopped
       part-way is INVALID too
     - the signature read does not depend on the module path it inherits, stops on an error, and falls back to a
       second PowerShell; an empty answer is never a status, and an empty installer exit code is never a 0
     - the recovery rule follows the screen: retry only when the screen said to check AUTOMATION and the routine is
       not listed there
     - the workflow wiring: the journey job is opt-in, runs the driver in installed mode on its own VM, keeps tokens
       out of the step that runs the app, and uploads the receipt whatever the verdict
     - installed mode refuses to run anywhere but a hosted VM (the app is single-instance: never on a desk). */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

(async () => {
  const M = await import('../scripts/qa/installed-journey-once-routine.mjs');
  const P = M.INPUT.prompt;
  const RUN_AT = 1796220000000;
  const job = (over) => Object.assign({ id: 'job-1', name: P.slice(0, 45) + '…', prompt: P, schedule: { kind: 'once', runAt: RUN_AT, display: 'once at x' }, agentId: 'agent', dockId: 'p11', runsLine: true, enabled: true, state: 'scheduled' }, over || {});
  const row = (over) => Object.assign({ id: 'job-1', name: P.slice(0, 45) + '…', text: P.slice(0, 45) + '… once' }, over || {});
  const good = (over) => Object.assign({
    injection: { fired: 1, response: { status: 200, ok: true, jobId: 'job-1' } },
    expectedRunAt: RUN_AT, restarted: true, restartedDetail: 'pid 1 -> 2',
    readback: { ui: { present: true, rows: [row()] }, api: { jobs: [job()] }, disk: { readable: true, jobs: [job()] } },
    identity: { required: false },
  }, over || {});

  // ---- PASS
  {
    const v = M.judge(good());
    A.eq(v.verdict, 'PASS', 'one routine everywhere with the requested settings passes');
    A.eq(v.counts, { ui: 1, api: 1, disk: 1 }, 'counts are reported per read');
    A.eq(v.failed, [], 'nothing failed');
    A.eq(v.settings.disk.runAt, RUN_AT, 'the stored run time is in the verdict');
  }
  // other routines on the station never count as this one
  {
    const other = job({ id: 'other', prompt: 'something else', name: 'something else' });
    const v = M.judge(good({ readback: { ui: { present: true, rows: [row(), row({ id: 'other', name: 'something else', text: 'something else' })] }, api: { jobs: [job(), other] }, disk: { readable: true, jobs: [other, job()] } } }));
    A.eq(v.verdict, 'PASS', 'a different routine beside it does not change the count');
  }

  // ---- the customer's symptom: missing after the reopen
  {
    const v = M.judge(good({ readback: { ui: { present: true, rows: [] }, api: { jobs: [] }, disk: { readable: true, jobs: [] } } }));
    A.eq(v.verdict, 'FAIL', 'no routine after the reopen fails');
    A.ok(v.failed.includes('count.ui-list') && v.failed.includes('count.api') && v.failed.includes('count.disk'), 'all three counts say so');
  }
  {
    const v = M.judge(good({ readback: { ui: { present: true, rows: [] }, api: { jobs: [job()] }, disk: { readable: true, jobs: [job()] } } }));
    A.eq(v.verdict, 'FAIL', 'stored but absent from the AUTOMATION list (the report as written) fails');
    A.eq(v.failed, ['count.ui-list'], 'only the list count fails');
  }
  {
    const v = M.judge(good({ readback: { ui: { present: false, rows: [] }, api: { jobs: [job()] }, disk: { readable: true, jobs: [job()] } } }));
    A.ok(v.failed.includes('count.ui-list'), 'a list that never came on screen is not a count of one');
  }
  {
    const v = M.judge(good({ readback: { ui: { present: true, rows: [row()] }, api: { jobs: [job()] }, disk: { readable: false, error: 'ENOENT', jobs: [] } } }));
    A.eq(v.verdict, 'FAIL', 'an unreadable store on disk fails');
    A.ok(/ENOENT/.test(v.checks['count.disk'].detail), 'and says why');
  }

  // ---- duplicate
  {
    const two = [job(), job({ id: 'job-2' })];
    const v = M.judge(good({ readback: { ui: { present: true, rows: [row(), row({ id: 'job-2' })] }, api: { jobs: two }, disk: { readable: true, jobs: two } } }));
    A.eq(v.verdict, 'FAIL', 'two routines fail');
    A.eq(v.counts, { ui: 2, api: 2, disk: 2 }, 'and the receipt shows two');
    A.ok(['count.ui-list', 'count.api', 'count.disk'].every((k) => v.failed.includes(k)), 'each of the three reads reports the duplicate');
    // a duplicate in ONE read alone is caught by that read's own count
    const one = { ui: { present: true, rows: [row()] }, api: { jobs: [job()] }, disk: { readable: true, jobs: [job()] } };
    const inUi = M.judge(good({ readback: Object.assign({}, one, { ui: { present: true, rows: [row(), row({ id: 'job-2' })] } }) }));
    A.ok(inUi.failed.includes('count.ui-list') && !inUi.failed.includes('count.api') && !inUi.failed.includes('count.disk'), 'two rows in the list alone fail the list count');
    const inApi = M.judge(good({ readback: Object.assign({}, one, { api: { jobs: two } }) }));
    A.ok(inApi.failed.includes('count.api') && !inApi.failed.includes('count.ui-list') && !inApi.failed.includes('count.disk'), 'two jobs in the api alone fail the api count');
    const onDisk = M.judge(good({ readback: Object.assign({}, one, { disk: { readable: true, jobs: two } }) }));
    A.ok(onDisk.failed.includes('count.disk') && !onDisk.failed.includes('count.ui-list') && !onDisk.failed.includes('count.api'), 'two jobs on disk alone fail the disk count');
  }

  // ---- kept, but not as requested
  for (const [label, over] of [
    ['another run time', { schedule: { kind: 'once', runAt: RUN_AT + 3600000 } }],
    ['not ONCE', { schedule: { kind: 'cron', runAt: RUN_AT } }],
    ['another agent', { agentId: 'scout' }],
    ['paused', { enabled: false }],
    ['not starting its line', { runsLine: false }],
  ]) {
    const j = job(over);
    const v = M.judge(good({ readback: { ui: { present: true, rows: [row()] }, api: { jobs: [j] }, disk: { readable: true, jobs: [j] } } }));
    A.eq(v.verdict, 'FAIL', label + ' fails');
    A.eq(v.failed, ['settings.as-requested'], label + ': the settings check is the one that fails');
  }
  {
    const v = M.judge(good({ injection: { fired: 1, response: { status: 200, ok: true, jobId: 'job-0' } } }));
    A.eq(v.failed, ['settings.as-requested'], 'a kept routine that is not the one saved before the lost reply fails');
  }
  {
    const v = M.judge(good({ expectedRunAt: null }));
    A.eq(v.verdict, 'FAIL', 'an unknown picked time can never pass the run-time check');
  }

  // ---- INVALID: the input was not delivered
  A.eq(M.judge(good({ injection: { fired: 0 } })).verdict, 'INVALID', 'the reply was never dropped: nothing is concluded');
  A.eq(M.judge(good({ injection: { fired: 1, response: { status: 500, ok: false, jobId: null } } })).verdict, 'INVALID', 'the station had not saved before the loss: nothing is concluded');
  {
    // the station answered and the reply reached the page: the save was acknowledged, so this was not the journey
    const v = M.judge(good({ injection: { fired: 0, response: { status: 200, ok: true, jobId: 'job-1' } } }));
    A.eq(v.verdict, 'INVALID', 'a reply that was read but never dropped is not the input');
    A.eq(v.failed, ['input.acknowledgement-interrupted'], 'and the interruption check is the one that says so');
  }
  A.eq(M.judge(good({ restarted: false })).verdict, 'INVALID', 'the app was not restarted: nothing is concluded');
  A.eq(M.judge(good({ injection: { fired: 0 }, readback: { ui: { present: true, rows: [] }, api: { jobs: [] }, disk: { readable: true, jobs: [] } } })).verdict, 'INVALID', 'INVALID wins over FAIL');

  // ---- installed identity
  {
    const id = { required: true, installerHashOk: true, installerHashDetail: 'ok', signatureRead: true, signatureOk: true, signatureDetail: 'ok', buildRead: true, buildOk: true, buildDetail: 'ok' };
    A.eq(M.judge(good({ identity: id })).verdict, 'PASS', 'installed run with matching installer and build passes');
    A.eq(M.judge(good({ identity: Object.assign({}, id, { installerHashOk: false }) })).failed, ['identity.installer-hash'], 'a wrong installer hash fails');
    A.eq(M.judge(good({ identity: Object.assign({}, id, { buildOk: false }) })).failed, ['identity.running-build'], 'a wrong or dirty running build fails');
    A.eq(M.judge(good({ identity: Object.assign({}, id, { signatureOk: false }) })).failed, ['identity.installer-signature'], 'an installer whose signature is not valid fails');
    A.ok(!('identity.installer-hash' in M.judge(good()).checks), 'a dry run carries no installer identity checks');

    // READ versus RESULT. Not read = nothing is known about the installer: INVALID, the read named, no signature verdict.
    const unread = M.judge(good({ identity: Object.assign({}, id, { signatureRead: false, signatureOk: false, signatureDetail: 'powershell.exe (exit 1): the module could not be loaded' }) }));
    A.eq(unread.verdict, 'INVALID', 'a signature that could not be read is INVALID, not a FAIL of the build');
    A.eq(unread.failed, ['input.installer-signature-read'], 'and the read is the check that says so');
    A.ok(!('identity.installer-signature' in unread.checks), 'no signature verdict is given for a signature nobody read');
    A.ok(/could not be read: powershell\.exe \(exit 1\): the module could not be loaded/.test(unread.checks['input.installer-signature-read'].detail), 'the reason is in the receipt');
    // the receipt of run 46947247717, as the old driver saw it: a "status" of nothing. It must never read as a result.
    const run2 = M.judge(good({ identity: Object.assign({}, id, { signatureRead: undefined, signatureOk: false, signatureDetail: 'Authenticode signature is ' }) }));
    A.eq([run2.verdict, run2.failed], ['INVALID', ['input.installer-signature-read']], 'an identity with no read recorded is INVALID');
    // read, and genuinely bad: that IS the build failing
    for (const status of ['NotSigned', 'HashMismatch', 'NotTrusted', 'UnknownError']) {
      const bad = M.judge(good({ identity: Object.assign({}, id, { signatureRead: true, signatureOk: false, signatureDetail: 'Authenticode signature is ' + status }) }));
      A.eq([bad.verdict, bad.failed], ['FAIL', ['identity.installer-signature']], 'a signature read as ' + status + ' is a FAIL');
    }
    const noBuild = M.judge(good({ identity: Object.assign({}, id, { buildRead: false, buildOk: false, buildDetail: 'starnet_build_info failed: no such command' }) }));
    A.eq([noBuild.verdict, noBuild.failed], ['INVALID', ['input.running-build-read']], 'a running build that did not report its source is INVALID');
    A.ok(!('identity.running-build' in noBuild.checks), 'and gets no build verdict');
    // everything else passed and only the read failed: still not a PASS
    A.ok(unread.checks['count.disk'].pass && unread.checks['settings.as-requested'].pass && unread.verdict !== 'PASS', 'a passed journey with an unread signature is not a PASS');
  }

  // ---- a driver that stopped part-way concludes nothing
  {
    const stopped = M.judge(good({ driverError: 'Error: the reopened app did not reach the station floor\n    at reachFloor' }));
    A.eq([stopped.verdict, stopped.failed], ['INVALID', ['input.driver-completed']], 'a stopped driver is INVALID even when what it read so far looks right');
    A.ok(/the driver stopped: Error: the reopened app did not reach the station floor$/.test(stopped.checks['input.driver-completed'].detail), 'the first line of the error is the reason');
    A.ok(M.judge(good()).checks['input.driver-completed'].pass, 'a driver that ran every step says so');
    const stoppedEmpty = M.judge(good({ driverError: 'Error: x', readback: { ui: { present: true, rows: [] }, api: { jobs: [] }, disk: { readable: true, jobs: [] } } }));
    A.eq(stoppedEmpty.verdict, 'INVALID', 'missing reads after a stop are not a FAIL of the build');
  }

  // ---- the signature read itself (fakes: no PowerShell needed)
  {
    const valid = JSON.stringify({ status: 'Valid', statusMessage: 'Signature verified.', signer: 'CN=X', thumbprint: 'AB', engine: '5.1', module: 'C:\\Windows\\x.psd1' });
    const calls = [];
    const fake = (answers) => (exe, args, opts) => { calls.push({ exe, args, env: opts.env }); return answers[exe]; };
    // the environment handed to the reader never carries a module path, in any casing, and names the file
    const r1 = M.readAuthenticode('C:\\x\\setup.exe', { env: { PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules', psmodulepath: 'x', PATH: 'p' }, spawn: fake({ 'powershell.exe': { status: 0, stdout: valid, stderr: '' } }) });
    A.eq([r1.read, r1.exe, r1.status, r1.signer, r1.attempts], [true, 'powershell.exe', 'Valid', 'CN=X', []], 'a status from the first reader is the read');
    A.eq(Object.keys(calls[0].env).sort(), ['PATH', 'P_FILE'], 'the reader starts without any PSModulePath');
    A.eq(calls[0].env.P_FILE, 'C:\\x\\setup.exe', 'and is told the file through its environment, never the command line');
    A.ok(/^\$ErrorActionPreference='Stop'; Import-Module \(Join-Path \$PSHOME /.test(calls[0].args[calls[0].args.length - 1]), 'the script stops on error and imports the module from the reader\'s own home');
    // exactly what run 46947247717 returned: exit 0, every field empty. Not a read; the next reader is asked.
    calls.length = 0;
    const r2 = M.readAuthenticode('f', { env: {}, spawn: fake({ 'powershell.exe': { status: 0, stdout: '{"status":"","thumbprint":"","signer":""}', stderr: "Get-AuthenticodeSignature : The 'Get-AuthenticodeSignature' command was found in the module 'Microsoft.PowerShell.Security', but the module could not be loaded." }, pwsh: { status: 0, stdout: valid, stderr: '' } }) });
    A.eq([r2.read, r2.exe, r2.status], [true, 'pwsh', 'Valid'], 'an empty status is not a read; the second reader answers');
    A.eq(calls.map((c) => c.exe), ['powershell.exe', 'pwsh'], 'readers are asked in order');
    A.ok(r2.attempts.length === 1 && r2.attempts[0].exe === 'powershell.exe' && /could not be loaded/.test(r2.attempts[0].error), 'the failed attempt and its error are kept');
    const r3 = M.readAuthenticode('f', { env: {}, spawn: fake({ 'powershell.exe': { status: 1, stdout: '', stderr: 'Import-Module : boom' }, pwsh: { status: null, stdout: '', stderr: '', error: new Error('spawn pwsh ENOENT') } }) });
    A.eq(r3.read, false, 'no reader answered: not read');
    A.eq(r3.attempts.map((t) => [t.exe, t.exit]), [['powershell.exe', 1], ['pwsh', null]], 'both attempts are reported');
    A.ok(/boom/.test(r3.attempts[0].error) && /ENOENT/.test(r3.attempts[1].error), 'with their errors');
    const r4 = M.readAuthenticode('f', { env: {}, spawn: fake({ 'powershell.exe': { status: 0, stdout: 'not json', stderr: '' }, pwsh: { status: 0, stdout: JSON.stringify({ status: 'NotSigned', signer: '', thumbprint: '' }), stderr: '' } }) });
    A.eq([r4.read, r4.status], [true, 'NotSigned'], 'NotSigned is a read (and then a FAIL), not an unreadable signature');
    A.eq(M.powerShellEnv({ PSMODULEPATH: 'a', PsModulePath: 'b', Keep: '1' }, { P_FILE: 'f' }), { Keep: '1', P_FILE: 'f' }, 'powerShellEnv drops the module path in any casing');
    // a reader that printed a status but exited non-zero did not finish cleanly: not a read
    const r5 = M.readAuthenticode('f', { env: {}, engines: ['powershell.exe'], spawn: fake({ 'powershell.exe': { status: 1, stdout: valid, stderr: 'something went wrong after' } }) });
    A.eq([r5.read, r5.attempts.length, r5.attempts[0].exit], [false, 1, 1], 'a status from a reader that exited non-zero is not a read');
    // an exit code is text until it is proven a number
    A.eq([M.parseExitCode('0'), M.parseExitCode(' 1223\r\n'), M.parseExitCode('-1')], [0, 1223, -1], 'exit codes parse');
    for (const bad of ['', '   ', 'True', '0x1', null, undefined]) A.throws(() => M.parseExitCode(bad, 'the installer'), 'an exit code of ' + JSON.stringify(bad) + ' is an error, never 0');
  }

  // ---- the same read, for real, where Windows PowerShell exists (never on a hosted Linux gate)
  if (process.platform === 'win32') {
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-sig-read-'));
    try {
      // a module folder that comes FIRST on the path and that Windows PowerShell cannot load, as PowerShell 7's own is not
      const mods = path.join(dir, 'ps7', 'Modules'), mod = path.join(mods, 'Microsoft.PowerShell.Security');
      fs.mkdirSync(mod, { recursive: true });
      fs.writeFileSync(path.join(mod, 'Microsoft.PowerShell.Security.psd1'), ['@{', 'GUID="a94c8c7e-9810-47c0-b8af-65089c13a35a"', 'ModuleVersion="7.0.0.0"', 'CompatiblePSEditions = @("Core")', 'PowerShellVersion="7.0"',
        'FunctionsToExport = @()', 'CmdletsToExport="Get-Acl", "Get-AuthenticodeSignature", "ConvertTo-SecureString"', 'AliasesToExport = @()', 'NestedModules="Microsoft.PowerShell.Security.dll"', '}'].join('\r\n'), 'ascii');
      const poisoned = Object.assign({}, process.env);
      for (const k of Object.keys(poisoned)) if (k.toLowerCase() === 'psmodulepath') delete poisoned[k];
      poisoned.PSModulePath = [mods, 'C:\\Program Files\\WindowsPowerShell\\Modules', 'C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules'].join(';');
      // existence check: the poison is real. The read the driver used in run 46947247717 returns that run's empty answer.
      const old = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$s=Get-AuthenticodeSignature -LiteralPath $env:P_FILE; @{status=[string]$s.Status;signer=[string]$s.SignerCertificate.Subject;thumbprint=[string]$s.SignerCertificate.Thumbprint}|ConvertTo-Json -Compress"], { env: Object.assign({}, poisoned, { P_FILE: process.execPath }), encoding: 'utf8' });
      A.eq([old.status, JSON.parse(String(old.stdout).trim()).status], [0, ''], 'under a first-on-path Security module it cannot load, the old read exits 0 with an empty status (the run-2 receipt)');
      A.ok(/found in the module\s+'Microsoft\.PowerShell\.Security', but the module could not be loaded/.test(String(old.stderr).replace(/\s+/g, ' ')), 'with the error the hosted log shows');
      const now = M.readAuthenticode(process.execPath, { env: poisoned, engines: ['powershell.exe'] });
      A.ok(now.read === true && typeof now.status === 'string' && now.status.length > 0, 'the driver\'s read answers with a status under the same module path (' + now.status + ')');
      A.ok(/system32.windowspowershell.v1\.0.modules.microsoft\.powershell\.security/i.test(String(now.module)), 'and it used Windows PowerShell\'s own copy of the module');
      const plain = path.join(dir, 'plain.txt'); fs.writeFileSync(plain, 'not a signed file');
      const none = M.readAuthenticode(plain, { env: poisoned, engines: ['powershell.exe'] });
      A.ok(none.read === true && none.status !== 'Valid' && none.status.length > 0, 'a file with no valid signature is READ as such (' + none.status + '), not unreadable');
      const gone = M.readAuthenticode(path.join(dir, 'missing.exe'), { env: poisoned, engines: ['powershell.exe'] });
      A.ok(gone.read === false && gone.attempts.length === 1 && gone.attempts[0].exit !== 0, 'a read that errors is reported as not read, with the reader\'s exit code');
      // a helper that fails must throw, and an empty answer must never become a number
      let threw = null; try { M.runPowerShell('Get-NoSuchCommandAtAll', {}, { env: poisoned }); } catch (e) { threw = e; }
      A.ok(threw && /PowerShell helper failed/.test(threw.message), 'a helper whose command fails throws instead of returning nothing');
      A.eq(M.runPowerShell("[string](1+1)", {}, { env: poisoned }), '2', 'and a helper that works returns its text');
      // the run-2 shape: an error in the middle, a later statement that still prints. The helper must stop at the error.
      let mid = null; try { M.runPowerShell("Get-NoSuchCommandAtAll; 'printed after the error'", {}, { env: poisoned }); } catch (e) { mid = e; }
      A.ok(mid && /PowerShell helper failed/.test(mid.message), 'a helper stops at the first error instead of going on and printing');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  // ---- every PowerShell script the driver itself sends parses
  {
    const W = await import('../scripts/qa/check-workflow-pwsh.mjs');
    const src = fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'qa', 'installed-journey-once-routine.mjs'), 'utf8');
    const sent = [...src.matchAll(/\bps\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse('"' + m[1] + '"'));
    A.eq(sent.length, 2, 'the driver sends two helper scripts through ps() (the silent install, the exe search)');
    A.ok(!/Number\(ps\(/.test(src) && /parseExitCode\(ps\(/.test(src), 'the installer exit code goes through parseExitCode (an empty answer would otherwise read as 0)');
    A.ok(!/execFileSync\('powershell/.test(src), 'no PowerShell is started outside the checked helpers');
    const engine = W.findPowerShell();
    if (!engine) console.log('note: no PowerShell on this machine; the driver\'s helper scripts were NOT parsed here');
    else {
      const res = W.parseBlocks([M.SIGNATURE_PS, ...sent.map((t) => "$ErrorActionPreference='Stop'; " + t)].map((text, i) => ({ job: 'driver', step: 'helper ' + i, line: 0, text })), engine);
      for (const b of res.blocks) A.eq(b.errors.map((e) => e.message), [], 'parses: ' + b.text.slice(0, 60));
    }
  }

  // ---- the screen's offer and the recovery rule
  A.eq(M.classifyScreenMessage('✕ save not confirmed — check AUTOMATION before retrying'), 'check-automation-before-retrying', 'the current refusal is read');
  A.eq(M.classifyScreenMessage('✓ saved · scheduling is now on — fires at NOVA'), 'confirmed', 'a confirmation is read');
  A.eq(M.classifyScreenMessage('✕ a similar routine already exists ("x") — reword the task; nothing new was created'), 'duplicate-refused', 'the duplicate refusal is read');
  A.eq(M.classifyScreenMessage('saving…'), 'none', 'a save still in flight is no offer');
  A.eq(M.classifyScreenMessage(''), 'none', 'no message is no offer');
  A.eq(M.classifyScreenMessage('✕ something new'), 'other', 'unknown words are not guessed at');
  A.eq(M.recoveryPlan('check-automation-before-retrying', 1).retry, false, 'listed in AUTOMATION: no retry');
  A.eq(M.recoveryPlan('check-automation-before-retrying', 0).retry, true, 'not listed in AUTOMATION: one retry on the kept draft');
  A.eq(M.recoveryPlan('confirmed', 0).retry, false, 'a confirmed save is never retried');
  A.eq(M.recoveryPlan('other', 0).retry, false, 'an unknown offer is never answered with a retry');
  A.eq(M.recoveryPlan('duplicate-refused', 0).retry, false, 'a duplicate refusal is never answered with a retry');

  // ---- matching is on the fixed task, never an id
  A.eq(M.matchJobs([job(), job({ prompt: P + ' ' }), null], P).length, 1, 'jobs match on the exact task text');
  A.eq(M.matchRows([row(), row({ name: 'unrelated', text: 'unrelated' })], P).length, 1, 'rows match on the task head the list prints');
  A.eq(M.settingsOf(job()).scheduleKind, 'once', 'settingsOf reads the schedule kind');
  A.eq(M.settingsOf(null), null, 'settingsOf of nothing is nothing');

  // ---- the receipt names what it is
  A.eq(M.RECEIPT_SCHEMA, 'starnet.installed-journey-receipt.v1', 'receipt schema id');
  A.ok(M.LIMITS.some((l) => /never reproduced/.test(l)) && M.LIMITS.some((l) => /reporter/.test(l)), 'the receipt says a pass does not name the cause or the reporter\'s recovery');

  // ---- installed mode never runs on a desk
  {
    const root = path.resolve(__dirname, '..');
    const env = Object.assign({}, process.env); delete env.GITHUB_ACTIONS; delete env.RUNNER_ENVIRONMENT;
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'qa', 'installed-journey-once-routine.mjs'), '--mode=installed', '--installer=C:\\nowhere\\x-setup.exe'], { env, encoding: 'utf8' });
    A.eq(r.status, 2, 'installed mode exits 2 off a hosted VM');
    A.ok(/only on a disposable GitHub-hosted Windows VM/.test(r.stderr), 'and says why');
    const c = spawnSync(process.execPath, [path.join(root, 'scripts', 'qa', 'installed-journey-once-routine.mjs'), '--mode=installed', '--control=lose-store'], { env: Object.assign({}, env, { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' }), encoding: 'utf8' });
    A.ok(c.status === 2, 'the destroy-the-store control is never accepted in installed mode (exit ' + c.status + ')');
    const m = spawnSync(process.execPath, [path.join(root, 'scripts', 'qa', 'installed-journey-once-routine.mjs')], { env, encoding: 'utf8' });
    A.eq(m.status, 2, 'no mode is a usage error');
  }

  // ---- workflow wiring
  {
    const root = path.resolve(__dirname, '..');
    const yml = fs.readFileSync(path.join(root, '.github', 'workflows', 't0-clean-install-proof.yml'), 'utf8');
    A.ok(/^      journey:$/m.test(yml), 'T0 has a journey input');
    const jobText = yml.split(/^  installed-journey:$/m)[1] || '';
    A.ok(jobText.length > 0, 'T0 has an installed-journey job');
    A.ok(/^    if: inputs\.journey != ''$/m.test(jobText), 'the journey job is opt-in: a plain T0 dispatch is unchanged');
    A.ok(/runs-on: windows-latest/.test(jobText), 'on its own hosted Windows VM');
    A.ok(/scripts\/qa\/installed-journey-once-routine\.mjs/.test(jobText) && /'--mode=installed'/.test(jobText), 'it runs the driver in installed mode');
    A.ok(/--expect-source-sha=/.test(jobText) && /--installer=/.test(jobText), 'with the exact installer and its expected source commit');
    A.ok(/inputs\.build_run_id != ''/.test(jobText) && /Installer hash mismatch/.test(jobText), 'a private candidate build is accepted only with its expected hash');
    const drive = jobText.split('Drive the journey through the installed UI')[1].split('- name:')[0];
    A.ok(!/TOKEN/.test(drive), 'no token reaches the step that runs the installed app');
    A.ok(!/taskkill|Stop-Process/.test(drive), 'no force-kill inside the journey step');
    const upload = jobText.slice(jobText.lastIndexOf('upload-artifact@v4'));
    A.ok(/if: always\(\)/.test(jobText.slice(jobText.lastIndexOf('- uses: actions/upload-artifact@v4'))), 'the evidence is uploaded whatever the verdict');
    // a failed run is never an empty one: the always-step writes a marker when the driver left no receipt, and a missing
    // file can only warn, so the upload never adds a second red step that hides the one that failed (run 46944993923)
    const show = jobText.split('Show the receipt and leave the runner clean')[1].split('- uses:')[0];
    A.ok(/if: always\(\)/.test(show) && /no-receipt\.json/.test(show) && /starnet\.installed-journey-no-receipt\.v1/.test(show), 'with no receipt, the always-step writes a no-receipt marker');
    A.ok(/if-no-files-found: warn/.test(upload) && !/if-no-files-found: error/.test(upload), 'a missing evidence file warns, it does not fail a second step');
    const prove = yml.split(/^  prove:$/m)[1].split(/^  installed-journey:$/m)[0];
    A.ok(!/journey/i.test(prove.replace(/#.*$/gm, '')), 'the clean-install proof job itself does not depend on the journey');
  }

  // ---- every pwsh block of the workflow parses (run 46944993923 died on the journey step's own syntax before the
  //      driver started: "(exit $LASTEXITCODE: 1 = FAIL ...)" in a double-quoted string is a scoped-variable reference)
  {
    const W = await import('../scripts/qa/check-workflow-pwsh.mjs');
    const root = path.resolve(__dirname, '..');
    const yml = fs.readFileSync(path.join(root, '.github', 'workflows', 't0-clean-install-proof.yml'), 'utf8');
    const blocks = W.extractPwshBlocks(yml);
    const journey = blocks.filter((b) => b.job === 'installed-journey');
    A.eq(journey.map((b) => b.step), [
      'Acquire the release installer and its source commit',
      'Acquire and verify the private candidate installer',
      'Drive the journey through the installed UI (fails unless the verdict is PASS)',
      'Show the receipt and leave the runner clean (always)',
    ], 'the four pwsh steps of the journey job are found');
    A.ok(blocks.filter((b) => b.job === 'prove').length >= 10, 'the clean-install proof job\'s pwsh steps are found too');
    A.ok(journey.every((b) => !/^\s/.test(b.text.split('\n')[0]) && b.text.trim().length > 0), 'blocks are dedented script text');
    A.ok(!/\$\{\{/.test(blocks.map((b) => b.text).join('\n')), 'runner expressions are replaced before parsing');
    // the journey's run blocks take every runner value through env: no ${{ }} is pasted into script text
    const rawJob = yml.split(/^  installed-journey:$/m)[1];
    const runBodies = rawJob.split(/^\s+run: \|$/m).slice(1).map((s) => s.split(/^\s+- /m)[0]);
    A.ok(runBodies.length === 4 && runBodies.every((b) => !/\$\{\{/.test(b)), 'no runner expression inside a journey script');
    const engine = W.findPowerShell();
    if (!engine) console.log('note: no PowerShell on this machine; the workflow pwsh parse was NOT run here');
    else {
      const res = W.parseBlocks(blocks, engine);
      for (const b of res.blocks) A.eq(b.errors.map((e) => e.message), [], 'pwsh parses [' + b.job + '] ' + b.step + ' (' + engine.exe + ' ' + engine.version + ')');
      // the check can fail: the exact line the hosted run died on, and a line that is fine
      const probe = W.parseBlocks([
        { job: 'x', step: 'the pushed line', line: 1, text: 'if ($LASTEXITCODE -ne 0) { throw "Installed journey verdict is not PASS (exit $LASTEXITCODE: 1 = FAIL, 3 = INVALID)" }' },
        { job: 'x', step: 'a sound line', line: 1, text: "$code = $LASTEXITCODE\nif ($code -ne 0) { throw ('exit {0}' -f $code) }" },
      ], engine).blocks;
      A.ok(probe[0].errors.length === 1 && /Variable reference is not valid/.test(probe[0].errors[0].message), 'the parser check rejects the line run 46944993923 died on');
      A.eq(probe[1].errors, [], 'and accepts a sound one');
    }
  }

  // ---- an abort outside the journey still leaves a receipt, and never over a real one
  {
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-journey-abort-'));
    try {
      A.eq(M.writeAbortReceipt(['--mode=installed'], new Error('x')), null, 'no --out, no abort receipt');
      const file = M.writeAbortReceipt(['--mode=installed', '--out=' + path.join(dir, 'ev')], new Error('could not load a module'));
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      A.eq([doc.schema, doc.verdict, doc.evidenceClass, doc.failed], [M.RECEIPT_SCHEMA, 'INVALID', 'installed', ['driver-abort']], 'an abort receipt is INVALID and says what it is');
      A.ok(/could not load a module/.test(doc.error) && /Nothing was observed/.test(doc.note), 'it carries the error and says nothing was observed');
      fs.writeFileSync(file, '{"verdict":"FAIL"}');
      A.eq(M.writeAbortReceipt(['--mode=installed', '--out=' + path.join(dir, 'ev')], new Error('later')), null, 'a receipt already written is never replaced');
      A.eq(JSON.parse(fs.readFileSync(file, 'utf8')).verdict, 'FAIL', 'and it is left as it was');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  A.report();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
