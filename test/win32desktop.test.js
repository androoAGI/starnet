'use strict';
const A = require('./_assert.js');
const { makeWin32DesktopDriver, powershellPath } = require('../sidecar/tools/builtin/win32desktop.js');
const CP = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Execute the actual PowerShell dispatch, replacing only native screen/input calls.
// Mocking execFile's response cannot catch PowerShell command/alias precedence bugs.
async function checkNativeDispatch() {
  if (process.platform !== 'win32') return;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-mouse-dispatch-'));
  const nativeStub = `Add-Type @'
using System;
public static class StarNetNative {
  public static bool SetCursorPos(int x, int y) { Console.Error.WriteLine("cursor " + x + "," + y); return true; }
  public static void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra) { Console.Error.WriteLine("mouse " + flags); }
  public static string TypeText(string text) { int sum = 0; foreach (char c in text) sum += c; Console.Error.WriteLine("type " + text.Length + " " + sum); return text == "fail" ? "SendInput failed at character 1 of 4: Windows took 0 of 2 events (Win32 error 87, INPUT size 32 bytes)" : null; }
}
'@`;
  const traces = [];
  const driver = makeWin32DesktopDriver({ execFile: (exe, args, opts, cb) => {
    const program = args[args.length - 1].replace(/Add-Type @'[\s\S]*?'@/, nativeStub);
    if (program === args[args.length - 1] || program.includes('DllImport(')) {
      return cb(new Error('native input stub was not installed; refusing to execute regression'));
    }
    CP.execFile(exe, [...args.slice(0, -1), program], { ...opts, cwd }, (err, stdout, stderr) => {
      traces.push(String(stderr).trim().split(/\r?\n/).filter(Boolean));
      cb(err, stdout, stderr);
    });
  } });
  try {
    for (const [action, expected] of [
      [{ action: 'move', x: 306, y: 994 }, ['cursor 306,994']],
      [{ action: 'click', x: 306, y: 994 }, ['cursor 306,994', 'mouse 2', 'mouse 4']],
      [{ action: 'double_click', x: 306, y: 994 }, ['cursor 306,994', 'mouse 2', 'mouse 4', 'mouse 2', 'mouse 4']],
      [{ action: 'drag', x: 306, y: 994, dx: -20, dy: 15 }, ['cursor 306,994', 'mouse 2', 'cursor 286,1009', 'mouse 4']],
      [{ action: 'move', x: -306, y: 0 }, ['cursor -306,0']]
    ]) {
      A.eq(await driver.perform(action), 'performed ' + action.action, action.action + ' executes in real PowerShell');
      A.eq(traces.at(-1), expected, action.action + ' dispatches exact native coordinates and mouse order');
    }
    // typing goes through the same real dispatch: the whole text reaches the native call once, line breaks and all, as data
    const typed = "héllo\nwörld '; exit";
    A.eq(await driver.perform({ action: 'type', text: typed }), 'performed type', 'type executes in real PowerShell');
    A.eq(traces.at(-1), ['type ' + typed.length + ' ' + Array.from(typed).reduce((n, c) => n + c.charCodeAt(0), 0)], 'the text reaches the native call whole: every character, its line break, and nothing in it is run');
    let failed = '';
    try { await driver.perform({ action: 'type', text: 'fail' }); } catch (e) { failed = String(e && e.message); }
    A.ok(/SendInput failed at character 1 of 4: Windows took 0 of 2 events \(Win32 error 87, INPUT size 32 bytes\)/.test(failed), 'a native failure reaches the caller with what Windows said: ' + failed);
    A.eq(fs.readdirSync(cwd), [], 'movement actions create no filesystem artifacts');
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}

/* A LONG TEXT GETS THE TIME IT TAKES TO TYPE (release hunt 2026-11-27). The driver pauses after every character, and on
   Windows that pause really lasts one 15.6 ms timer tick, so 1,000 characters take 15.6 s. Every helper call was killed
   at one fixed 20 s: a text past about 1,200 characters was cut partway, the error was the helper's command line, the
   first part stayed in the user's app and a retry would type it again. Pinned here, with nothing typed anywhere:
     · the timeout of a typing call scales with its text (20 s + 32 ms a character, 5 minutes at most), a caller-supplied
       timeout still wins, and no other action's timeout moves;
     · a typing call that is cut short says part of the text may already be in the app, and to look before typing again;
     · a typing call (and only a typing call) is handed the run's stop signal, so it does not type on after a stop. */
const CUT_SHORT_TAIL = ' partway: part of the text may already be in the app. Look at the app before typing again (take a screenshot), and type only what is missing.';
async function checkTypingTimeout() {
  const W = require('../sidecar/tools/builtin/win32desktop.js');
  const typeTimeoutMs = typeof W.typeTimeoutMs === 'function' ? W.typeTimeoutMs : () => 0;
  A.eq(typeof W.typeTimeoutMs, 'function', 'the driver says how long a typing call may take for its text');
  A.eq([0, 1000, 1300, 3000, 9000, 200000].map(n => typeTimeoutMs('x'.repeat(n))), [20000, 52000, 61600, 116000, 300000, 300000],
    'a typing call gets 20 s plus 32 ms a character, 5 minutes at most');
  A.eq([typeTimeoutMs(null), typeTimeoutMs(undefined), typeTimeoutMs(12345)], [20000, 20000, 20160], 'a missing text is no text, and a number is typed as its digits');
  // the allowance covers the real pace with margin: 15.6 ms a character measured, 22.5 ms seen on a loaded machine, and 3 s for PowerShell to start
  for (const n of [100, 1000, 1300, 3000, 9000]) {
    A.ok(typeTimeoutMs('x'.repeat(n)) >= 3000 + n * 22.5, n + ' characters fit their timeout at the slowest pace seen (' + typeTimeoutMs('x'.repeat(n)) + ' ms for ' + Math.round(3000 + n * 22.5) + ' ms of typing)');
  }

  // what the driver hands execFile, read off a fake one: no PowerShell, no desktop
  const seen = [];
  let failWith = null;   // (opts) => [err, stderr]: the next calls fail this way
  const fake = (exe, args, opts, cb) => {
    seen.push(opts);
    if (failWith) { const [err, stderr] = failWith(opts); return cb(err, '', stderr || ''); }
    const request = JSON.parse(opts.env.STARNET_REMOTE_DESKTOP_REQUEST);
    cb(null, JSON.stringify(request.kind === 'perform' ? { ok: true, action: request.action.action } : { title: 'Notepad', process: 'notepad', size: 40, pointer: 8, width: 2, height: 1, data: '' }), '');
  };
  const driver = makeWin32DesktopDriver({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, execFile: fake });
  const long = 'x'.repeat(3000);
  await driver.perform({ action: 'type', text: long });
  A.eq(seen.at(-1).timeout, 116000, 'the helper call that types 3,000 characters is given 116 s, not one fixed 20 s');
  await driver.perform({ action: 'type', text: 'hi' });
  A.eq(seen.at(-1).timeout, 20064, 'a short text keeps the 20 s every call gets (plus its two characters)');
  const stop = new AbortController();
  for (const action of [{ action: 'move', x: 1, y: 1 }, { action: 'click', x: 1, y: 1 }, { action: 'double_click', x: 1, y: 1 }, { action: 'drag', x: 1, y: 1, dx: 2, dy: 2 },
    { action: 'scroll', dy: 1 }, { action: 'key', key: 'enter' }, { action: 'hotkey', keys: ['ctrl', 'a'] }, { action: 'wait', durationMs: 5 }, { action: 'screenshot' }]) {
    await driver.perform(Object.assign({ text: long }, action), { signal: stop.signal });
    A.eq([seen.at(-1).timeout, 'signal' in seen.at(-1)], [20000, false], action.action + ' keeps its 20 s, whatever text rides along, and is never handed a stop signal');
  }
  await driver.foreground(); await driver.capture(); await driver.windowAt(1, 1); await driver.inputSize();
  A.eq(seen.slice(-4).map(o => [o.timeout, 'signal' in o]), [[20000, false], [20000, false], [20000, false], [20000, false]], 'the foreground, capture, window and structure probes keep their 20 s');
  const pinned = makeWin32DesktopDriver({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, execFile: fake, timeoutMs: 7000 });
  await pinned.perform({ action: 'type', text: long });
  A.eq(seen.at(-1).timeout, 7000, 'a caller-supplied timeout still wins over the typing allowance');
  await driver.perform({ action: 'type', text: 'hi' }, { signal: stop.signal });
  A.ok(seen.at(-1).signal === stop.signal, 'a typing call is handed the run\'s stop signal, so a stop or the tool\'s own timeout ends the typing');
  await driver.perform({ action: 'type', text: 'hi' });
  A.eq('signal' in seen.at(-1), false, 'with no signal given the call is made as before');

  // the error of a typing call that was cut short. The shapes are Node's own: a timeout kill is { killed: true, signal }
  // with the command line as its message; a stopped call is an AbortError (both checked against the real thing below).
  const failing = async (action, call) => { try { await driver.perform(action, call); return ''; } catch (e) { return String(e && e.message); } };
  const commandLine = 'Command failed: C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -NonInteractive -Command $ErrorActionPreference = \'Stop\' Add-Type ...';
  failWith = () => [Object.assign(new Error(commandLine), { killed: true, signal: 'SIGTERM', code: null }), ''];
  A.eq(await failing({ action: 'type', text: long }), 'typing did not finish within 116 s and was stopped' + CUT_SHORT_TAIL,
    'a typing call that ran out of time says part of the text may already be in the app, and to look before typing again');
  A.eq(await failing({ action: 'click', x: 1, y: 1 }), commandLine, 'another action that ran out of time reports as it did before');
  failWith = () => [Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' }), ''];
  A.eq(await failing({ action: 'type', text: long }, { signal: stop.signal }), 'typing was stopped' + CUT_SHORT_TAIL, 'a typing call that was stopped says the same about the text already typed');
  failWith = () => [Object.assign(new Error(commandLine), { killed: false, code: 1 }), 'SendInput failed at character 3 of 3000: Windows took 0 of 2 events (Win32 error 5, INPUT size 40 bytes)'];
  A.eq(await failing({ action: 'type', text: long }), 'SendInput failed at character 3 of 3000: Windows took 0 of 2 events (Win32 error 5, INPUT size 40 bytes)', 'a typing call Windows refused still says what Windows said');
  failWith = null;
}

/* The same two endings against the real thing on Windows: the real execFile and the real PowerShell run the real dispatch,
   with the native class replaced by one whose TypeText only sleeps. Nothing is typed and no window is touched. Whether
   the helper is stopped while it starts or while it "types", the call ends the same way, so load cannot change the result. */
async function checkTypingCutShortForReal() {
  if (process.platform !== 'win32') { console.log('typing cut-short not run against a real PowerShell on this host (the error shapes are checked above).'); return; }
  const sleeper = `Add-Type @'
using System;
public static class StarNetNative {
  public static string TypeText(string text) { System.Threading.Thread.Sleep(60000); return null; }
}
'@`;
  const seen = [];
  const stubbed = (exe, args, opts, cb) => {
    const program = args[args.length - 1].replace(/Add-Type @'[\s\S]*?'@/, sleeper);
    if (program === args[args.length - 1] || program.includes('DllImport(')) return cb(new Error('native input stub was not installed; refusing to execute regression'));
    seen.push(opts);
    // run from the temp folder: a PowerShell that outlived its stop would write its module cache where it stands
    // (seen with a test profile that has no AppData), and that must never be this repo
    CP.execFile(exe, [...args.slice(0, -1), program], { ...opts, cwd: os.tmpdir() }, cb);
  };
  const failing = async (driver, call) => { const t0 = Date.now(); try { await driver.perform({ action: 'type', text: 'slow' }, call); return ['', Date.now() - t0]; } catch (e) { return [String(e && e.message), Date.now() - t0]; } };
  const [timedOut, timedOutMs] = await failing(makeWin32DesktopDriver({ execFile: stubbed, timeoutMs: 2000 }));
  A.eq(timedOut, 'typing did not finish within 2 s and was stopped' + CUT_SHORT_TAIL, 'a real helper that outlasts its timeout is stopped, and the error says part of the text may already be in the app');
  A.ok(timedOutMs < 30000, 'it was stopped at its timeout, not waited out (' + timedOutMs + ' ms)');
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new Error('tool timeout')), 1000);
  const [stopped, stoppedMs] = await failing(makeWin32DesktopDriver({ execFile: stubbed }), { signal: stop.signal });
  clearTimeout(timer);
  A.eq(stopped, 'typing was stopped' + CUT_SHORT_TAIL, 'a real helper stops when the run\'s signal fires, and says the same');
  A.ok(stoppedMs < 15000 && seen.at(-1) && seen.at(-1).timeout === 20128, 'it stopped on the signal, well inside its own ' + (seen.at(-1) && seen.at(-1).timeout) + ' ms (' + stoppedMs + ' ms)');
}

/* GitHub #196: SendInput is told the size of one INPUT and refuses any other. The union declared KEYBDINPUT alone, which
   measures 32 bytes on x64 where Windows expects 40, so every keyboard event was refused ("SendInput failed") in every
   Windows app. The declaration is checked as text on every host, and on Windows the real structure is compiled and
   measured by the real PowerShell the driver uses: nothing is typed. */
async function checkInputStructure() {
  const { POWERSHELL } = require('../sidecar/tools/builtin/win32desktop.js');
  const union = (/struct INPUTUNION \{([^}]*)\}/.exec(POWERSHELL) || [])[1] || '';
  for (const member of ['MOUSEINPUT mi', 'KEYBDINPUT ki', 'HARDWAREINPUT hi']) {
    A.ok(new RegExp('\\[FieldOffset\\(0\\)\\] public ' + member + ';').test(union), '#196: the INPUT union declares ' + member + ' at offset 0');
  }
  A.ok(/struct MOUSEINPUT \{ public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; \}/.test(POWERSHELL), '#196: MOUSEINPUT is declared in full');
  A.ok(/struct HARDWAREINPUT \{ public uint uMsg; public ushort wParamL; public ushort wParamH; \}/.test(POWERSHELL), '#196: HARDWAREINPUT is declared in full');
  A.ok(!/Pack\s*=/.test(POWERSHELL), '#196: no packing override: the structures keep native alignment');
  if (process.platform !== 'win32') { console.log('#196 structure size not measured on this host (the declaration is checked above).'); return; }
  const real = makeWin32DesktopDriver({});
  const measured = typeof real.inputSize === 'function' ? await real.inputSize() : { size: 0, pointer: 0 };
  A.eq(measured.size, measured.pointer === 8 ? 40 : 28, '#196: the INPUT handed to SendInput measures what Windows expects for this process (' + measured.size + ' bytes, pointer ' + measured.pointer + ')');
}

(async () => {
  const seen = [];
  const driver = makeWin32DesktopDriver({
    platform: 'win32', env: { SystemRoot: 'C:\\Windows' },
    execFile: (exe, args, opts, cb) => {
      seen.push({ exe, args, opts });
      const request = JSON.parse(opts.env.STARNET_REMOTE_DESKTOP_REQUEST);
      if (request.kind === 'capture') return cb(null, JSON.stringify({ width: 2, height: 1, data: 'iVBORw0KGgo=' }), '');
      if (request.kind === 'foreground') return cb(null, JSON.stringify({ title: 'Notepad', process: 'notepad' }), '');
      cb(null, JSON.stringify({ ok: true, action: request.action.action }), '');
    }
  });
  A.ok(driver, 'Windows creates the native driver');
  A.eq(powershellPath({ SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'native driver resolves the system PowerShell path');
  A.eq(await driver.perform({ action: 'type', text: "x'; Remove-Item C:\\*" }), 'performed type', 'action data is treated as data by the native bridge');
  A.eq(JSON.parse(seen[0].opts.env.STARNET_REMOTE_DESKTOP_REQUEST).action.text, "x'; Remove-Item C:\\*", 'untrusted action text travels only inside JSON');
  A.ok(!seen[0].args.join(' ').includes("Remove-Item"), 'action text is never interpolated into the PowerShell program');
  A.eq(await driver.foreground(), { title: 'Notepad', process: 'notepad' }, 'native foreground probe is returned as structured data');
  A.eq((await driver.capture()).width, 2, 'native capture returns image metadata');
  A.eq(makeWin32DesktopDriver({ platform: 'linux' }), null, 'non-Windows host has no native driver');
  await checkTypingTimeout();
  await checkInputStructure();
  await checkNativeDispatch();
  await checkTypingCutShortForReal();
  A.report('win32desktop.test');
})().catch(e => { console.error(e); process.exit(1); });
