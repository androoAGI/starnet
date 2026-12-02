/* sidecar/tools/builtin/win32desktop.js -- native Windows driver behind the remote-owner lease.

   This is intentionally separate from computer.js: the generic tool owns validation and the run-context
   boundary, while this module only translates an already-authorized action to the interactive Windows session.
   The PowerShell program is constant; action data travels as JSON in an environment variable, never as a
   command fragment.

   THE INPUT STRUCTURE IS THE WHOLE UNION (GitHub #196). SendInput takes the size of one INPUT and refuses any other. The
   union used to declare KEYBDINPUT alone, so on x64 it measured 32 bytes where Windows expects 40 (MOUSEINPUT is the
   widest member), every SendInput call returned 0, and typing was dead in every Windows app ("SendInput failed"). It now
   declares MOUSEINPUT, KEYBDINPUT and HARDWAREINPUT at native alignment: 40 bytes on x64, 28 on x86. The structures are
   built and sent in C# (TypeText), not field by field from PowerShell, and a failure carries what Windows said: the Win32
   error, how many events were taken and the structure size (#189 asked for the native error). A line break is the Enter
   key and a tab the Tab key, so a multi-line text arrives as lines in an editor that ignores a typed U+000A.

   ONE CHARACTER AT A TIME, AT A PACE AN EDITOR CAN FOLLOW (live proof in Notepad, 2026-11-22). After each character the
   driver waits for the foreground window's thread to come back to its message loop (a sent WM_NULL is answered only
   there) and then pauses min(5, 9000 / length) ms more. Sent with no pause at all the text was
   exact in a Notepad .log tab; in a .txt tab, where Windows 11 Notepad spell-checks and autocorrects as you type, the
   same text arrived with characters repeated and its Enter ahead of words typed before it, and at any pace Notepad
   rewrote "héllo" to "hello" by itself. That is the editor changing what was typed, which no pace can promise away:
   the tool result says "input dispatched; verify the outcome" for that reason.

   THE MEASURED PACE IS 15.6 MS A CHARACTER (release hunt 2026-11-27; the pauses timed alone, nothing typed, so the
   key events and the WM_NULL round trip come on top). A Windows sleep of 1 to 5 ms lasts one 15.6 ms timer tick, so
   the pause is a tick whatever it asks for: the pauses for 1,000 characters took 15.6 s and for 1,200 took 18.7 s,
   9,000 work out at 140 s, and one run on a loaded machine showed 22.5 ms a character. This comment used to say "at
   most nine seconds for a whole text", and every helper call was killed at one fixed 20 s, so a text past about 1,200
   characters was cut partway with its first part left in the app. A typing call now gets time for its text
   (typeTimeoutMs below). Past 9,000 characters the pause is 0. */
'use strict';

const CP = require('../../child-env.js').guardChildProcess(require('node:child_process'));
const { stationChildEnv } = require('../../child-env.js');

/* How long one helper call may run. Every call gets 20 s. A typing call gets 32 ms a character on top: two timer ticks
   for a pace measured at one, which also covers the 22.5 ms seen under load. The most is 5 minutes (9,000 characters
   work out at 140 to 200 s). The tool above adds its own 15 s to this (computer.js), so this limit is the one that fires. */
const CALL_TIMEOUT_MS = 20000;
const TYPE_PER_CHAR_MS = 32;
const TYPE_TIMEOUT_MAX_MS = 5 * 60000;
function typeTimeoutMs(text) {
  const length = String(text == null ? '' : text).length;
  return Math.min(TYPE_TIMEOUT_MAX_MS, CALL_TIMEOUT_MS + length * TYPE_PER_CHAR_MS);
}
const isTyping = payload => !!(payload && payload.kind === 'perform' && payload.action && String(payload.action.action) === 'type');
/* A typing call that was ended partway says so. Node reports its own timeout kill as { killed: true } and a stopped call
   as an AbortError; the helper printed nothing in either case, and err.message is only the command line. The first part
   of the text is in the app by then, and typing the whole text again would put it there twice. */
function typingCutShort(err, limitMs) {
  if (!err) return '';
  const stopped = err.name === 'AbortError' || err.code === 'ABORT_ERR';
  if (!stopped && !(err.killed === true && err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')) return '';
  return 'typing ' + (stopped ? 'was stopped' : 'did not finish within ' + Math.round(limitMs / 1000) + ' s and was stopped')
    + ' partway: part of the text may already be in the app. Look at the app before typing again (take a screenshot), and type only what is missing.';
}

const POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class StarNetNative {
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll", SetLastError=true)] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION U; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint nInputs, INPUT[] inputs, int cbSize);
  public static int InputSize() { return Marshal.SizeOf(typeof(INPUT)); }
  static INPUT Key(ushort vk, ushort scan, uint flags) { INPUT i = new INPUT(); i.type = 1; i.U.ki.wVk = vk; i.U.ki.wScan = scan; i.U.ki.dwFlags = flags; return i; }
  // One key press per UTF-16 unit (KEYEVENTF_UNICODE = 4, KEYEVENTF_KEYUP = 2); Enter for a line break and Tab for a tab.
  // Returns null when every event was taken, else what Windows said.
  [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, UIntPtr wParam, IntPtr lParam, uint flags, uint timeoutMs, out UIntPtr result);
  // The foreground window's thread has come back to its message loop (a sent WM_NULL is answered only there), then paceMs more.
  static void Settle(IntPtr window, int paceMs) {
    UIntPtr ignored;
    if (window != IntPtr.Zero) SendMessageTimeout(window, 0, UIntPtr.Zero, IntPtr.Zero, 0x0002, 300, out ignored);
    if (paceMs > 0) Thread.Sleep(paceMs);
  }
  public static string TypeText(string text) {
    int size = InputSize();
    int paceMs = text.Length > 0 ? Math.Min(5, 9000 / text.Length) : 0;
    IntPtr window = GetForegroundWindow();
    for (int n = 0; n < text.Length; n++) {
      char ch = text[n];
      if (ch == '\r' && n + 1 < text.Length && text[n + 1] == '\n') continue;
      INPUT[] keys = (ch == '\n' || ch == '\r') ? new INPUT[] { Key(0x0D, 0, 0), Key(0x0D, 0, 2) }
        : ch == '\t' ? new INPUT[] { Key(0x09, 0, 0), Key(0x09, 0, 2) }
        : new INPUT[] { Key(0, (ushort)ch, 4), Key(0, (ushort)ch, 4 | 2) };
      uint sent = SendInput(2, keys, size);
      if (sent != 2) return "SendInput failed at character " + (n + 1) + " of " + text.Length + ": Windows took " + sent + " of 2 events (Win32 error " + Marshal.GetLastWin32Error() + ", INPUT size " + size + " bytes)";
      Settle(window, paceMs);
    }
    return null;
  }
}
'@
function Emit($value) { [Console]::Out.Write(($value | ConvertTo-Json -Compress -Depth 4)) }
function Mouse($flag, $data) { [StarNetNative]::mouse_event([uint32]$flag, 0, 0, [uint32]$data, [UIntPtr]::Zero) }
# Avoid Move: PowerShell resolves its built-in Move-Item alias before a same-named function.
function Set-StarNetCursorPosition($x, $y) { if (-not [StarNetNative]::SetCursorPos([int]$x, [int]$y)) { throw 'SetCursorPos failed' } }
function UnicodeText([string]$text) { $failed = [StarNetNative]::TypeText($text); if ($failed) { throw $failed } }
function SendKey([string]$key) {
  $map = @{ 'enter' = '{ENTER}'; 'tab' = '{TAB}'; 'escape' = '{ESC}'; 'esc' = '{ESC}'; 'space' = ' '; 'backspace' = '{BACKSPACE}'; 'delete' = '{DELETE}'; 'del' = '{DELETE}'; 'up' = '{UP}'; 'down' = '{DOWN}'; 'left' = '{LEFT}'; 'right' = '{RIGHT}'; 'home' = '{HOME}'; 'end' = '{END}'; 'pageup' = '{PGUP}'; 'pagedown' = '{PGDN}' }
  $k = $key.Trim().ToLowerInvariant(); $send = $map[$k]; if (-not $send) { $send = '{' + $key.Trim().ToUpperInvariant() + '}' }
  [System.Windows.Forms.SendKeys]::SendWait($send)
}
function SendHotkey($keys) {
  $prefix = ''; $final = ''
  foreach ($key in @($keys)) {
    $k = ([string]$key).Trim().ToLowerInvariant()
    if ($k -eq 'ctrl' -or $k -eq 'control') { $prefix += '^' }
    elseif ($k -eq 'alt') { $prefix += '%' }
    elseif ($k -eq 'shift') { $prefix += '+' }
    else { $final = $k }
  }
  if (-not $final) { throw 'hotkey needs a non-modifier key' }
  $map = @{ 'enter' = '{ENTER}'; 'tab' = '{TAB}'; 'escape' = '{ESC}'; 'esc' = '{ESC}'; 'space' = ' '; 'backspace' = '{BACKSPACE}'; 'delete' = '{DELETE}'; 'del' = '{DELETE}'; 'up' = '{UP}'; 'down' = '{DOWN}'; 'left' = '{LEFT}'; 'right' = '{RIGHT}'; 'home' = '{HOME}'; 'end' = '{END}' }
  $tail = $map[$final]; if (-not $tail) { $tail = $final.ToUpperInvariant() }
  [System.Windows.Forms.SendKeys]::SendWait($prefix + $tail)
}
try {
  $request = $env:STARNET_REMOTE_DESKTOP_REQUEST | ConvertFrom-Json
  if ($request.kind -eq 'foreground') {
    $h = [StarNetNative]::GetForegroundWindow(); $title = New-Object Text.StringBuilder 1024; [void][StarNetNative]::GetWindowText($h, $title, $title.Capacity)
    [uint32]$windowPid = 0; [void][StarNetNative]::GetWindowThreadProcessId($h, [ref]$windowPid); $proc = ''; try { $proc = (Get-Process -Id $windowPid -ErrorAction Stop).ProcessName } catch {}
    Emit @{ title = $title.ToString(); process = $proc; pid = $windowPid }
  } elseif ($request.kind -eq 'windowAt') {
    # the TOP-LEVEL window a click at (x, y) lands in (GA_ROOT = 2), so a WebView child resolves to its app window
    $pt = New-Object StarNetNative+POINT; $pt.X = [int]$request.x; $pt.Y = [int]$request.y
    $h = [StarNetNative]::GetAncestor([StarNetNative]::WindowFromPoint($pt), 2); $title = New-Object Text.StringBuilder 1024; [void][StarNetNative]::GetWindowText($h, $title, $title.Capacity)
    [uint32]$windowPid = 0; [void][StarNetNative]::GetWindowThreadProcessId($h, [ref]$windowPid); $proc = ''; try { $proc = (Get-Process -Id $windowPid -ErrorAction Stop).ProcessName } catch { $proc = '' }
    Emit @{ title = $title.ToString(); process = $proc; pid = $windowPid }
  } elseif ($request.kind -eq 'inputSize') {
    # what SendInput will be told one INPUT measures, and what this process's pointer size makes right (40 on x64, 28 on x86)
    Emit @{ size = [StarNetNative]::InputSize(); pointer = [IntPtr]::Size }
  } elseif ($request.kind -eq 'capture') {
    $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object Drawing.Bitmap $vs.Width, $vs.Height
    $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $bmp.Size)
    $ms = New-Object IO.MemoryStream; $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
    Emit @{ width = $vs.Width; height = $vs.Height; data = [Convert]::ToBase64String($ms.ToArray()) }; $ms.Dispose()
  } elseif ($request.kind -eq 'perform') {
    $a = $request.action; $kind = [string]$a.action
    if ($kind -eq 'move') { Set-StarNetCursorPosition $a.x $a.y }
    elseif ($kind -eq 'click' -or $kind -eq 'double_click') { Set-StarNetCursorPosition $a.x $a.y; $count = if ($kind -eq 'double_click') { 2 } else { 1 }; for ($i = 0; $i -lt $count; $i++) { Mouse 0x0002 0; Mouse 0x0004 0 } }
    elseif ($kind -eq 'drag') { Set-StarNetCursorPosition $a.x $a.y; Mouse 0x0002 0; Start-Sleep -Milliseconds 30; Set-StarNetCursorPosition ([int]$a.x + [int]$a.dx) ([int]$a.y + [int]$a.dy); Mouse 0x0004 0 }
    elseif ($kind -eq 'scroll') { if ($a.dy) { Mouse 0x0800 ([int]$a.dy) }; if ($a.dx) { Mouse 0x1000 ([int]$a.dx) } }
    elseif ($kind -eq 'type') { UnicodeText ([string]$a.text) }
    elseif ($kind -eq 'key') { SendKey ([string]$a.key) }
    elseif ($kind -eq 'hotkey') { SendHotkey $a.keys }
    elseif ($kind -eq 'wait') { Start-Sleep -Milliseconds ([Math]::Min(10000, [Math]::Max(0, [int]$a.durationMs))) }
    elseif ($kind -ne 'screenshot') { throw ('unsupported action: ' + $kind) }
    Emit @{ ok = $true; action = $kind }
  } else { throw 'unknown desktop request' }
} catch { [Console]::Error.Write($_.Exception.Message); exit 1 }
`;

function powershellPath(env) {
  const root = String((env || process.env).SystemRoot || '').trim();
  return root ? root + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' : 'powershell.exe';
}

function makeWin32DesktopDriver(opts) {
  opts = opts || {};
  const platform = opts.platform || process.platform;
  if (platform !== 'win32') return null;
  const execFile = opts.execFile || CP.execFile;
  // no station secrets in the PowerShell helper's env (child-env.js); built per call so it tracks live keys
  const baseEnv = () => opts.env || stationChildEnv(process.env);
  // a caller-supplied timeout bounds every call, typing included; with none, a typing call gets time for its text
  const fixedTimeoutMs = Number(opts.timeoutMs) || 0;
  const timeoutFor = payload => fixedTimeoutMs || (isTyping(payload) ? typeTimeoutMs(payload.action.text) : CALL_TIMEOUT_MS);
  function invoke(payload, call) {
    return new Promise((resolve, reject) => {
      const envBase = baseEnv();
      const env = Object.assign({}, envBase, { STARNET_REMOTE_DESKTOP_REQUEST: JSON.stringify(payload) });
      const typing = isTyping(payload);
      const timeoutMs = timeoutFor(payload);
      const options = { windowsHide: true, timeout: timeoutMs, maxBuffer: 40 * 1024 * 1024, env };
      // A typing call can now run for minutes. When the run is stopped, or the tool's own timeout fires, the helper stops
      // with it instead of typing on into the user's app. Typing only: no other action is cut mid-way by a signal.
      if (typing && call && call.signal) options.signal = call.signal;
      execFile(powershellPath(envBase), ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL], options, (err, stdout, stderr) => {
        if (err) return reject(new Error((typing && typingCutShort(err, timeoutMs)) || String(stderr || err.message || 'native desktop command failed').trim()));
        try { resolve(JSON.parse(String(stdout || ''))); }
        catch (_) { reject(new Error('native desktop command returned no valid result')); }
      });
    });
  }
  return {
    // call = { signal? }: the run's abort signal, honoured for a typing call (see invoke)
    perform: async (action, call) => { const out = await invoke({ kind: 'perform', action: action || {} }, call); return out && out.action ? 'performed ' + out.action : 'performed'; },
    capture: () => invoke({ kind: 'capture' }),
    foreground: () => invoke({ kind: 'foreground' }),
    windowAt: (x, y) => invoke({ kind: 'windowAt', x: Number(x) || 0, y: Number(y) || 0 }),
    inputSize: () => invoke({ kind: 'inputSize' }),
    _invoke: invoke
  };
}

module.exports = { makeWin32DesktopDriver, powershellPath, POWERSHELL, typeTimeoutMs, _internals: { CALL_TIMEOUT_MS, TYPE_PER_CHAR_MS, TYPE_TIMEOUT_MAX_MS, typingCutShort } };
