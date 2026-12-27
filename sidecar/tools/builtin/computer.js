/* sidecar/tools/builtin/computer.js - legacy computer-use contract.
   This module owns the schema and host authority boundary, delegating native
   operations to the Windows driver or an injected driver.

   makeComputerTools({ driver?, platform? }) -> { useTool, register(reg), _internals }
     platform (default process.platform) names the desktop in the description (runtimeinfo.js hostFacts)
     driver.perform(action, { signal }) -> Promise   (signal: the run's abort signal; the Windows driver stops a typing call on it)
     driver.capture()       -> Promise<{ width, height, ... } | string>
*/
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.SK = root.SK || {}; root.SK.tools = root.SK.tools || {}; (root.SK.tools.builtin = root.SK.tools.builtin || {}).computer = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const win32 = require('./win32desktop.js');
  const RuntimeInfo = require('../../runtimeinfo.js');   // hostFacts: the desktop the description may name

  const ACTIONS = ['screenshot', 'move', 'click', 'double_click', 'drag', 'scroll', 'type', 'key', 'hotkey', 'wait'];
  const ACTION_TIMEOUT_MS = 15000;   // one computer.use call: the focus probe, the action, the capture after it
  // Keyboard input lands in whatever window has FOCUS — these are the actions the focus-truth guard covers.
  const KEYBOARD_ACTIONS = ['type', 'key', 'hotkey'];
  // The harness's own window (desktop shell exe or a browser tab titled STARNET). Typing into it is never the
  // intent — it means the target app lost focus (the 2026-07-08 "typed the song into its own chat box" incident).
  const SELF_WINDOW_RE = /starnet/i;
  /* STARNET IS NEVER DRIVEN THROUGH THE SCREEN (2026-10-13). Asked in a group chat to configure a conveyor, a lead with no
     station tools spent 21 minutes clicking StarNet's own Workflow panel (~110 screenshot→click round trips) and then
     scripted keystrokes at the StarNet window — while station.plan/build does the same job in the background behind one
     card. So a click or keystroke that would land IN StarNet is refused and pointed at those tools. Structural: the
     top-level window under the point (or the focused one, for keys) is matched by its owning process — the desktop
     shell that spawned this sidecar (selfPids) or its exe name — and, for StarNet open in a browser tab, its title. */
  const POINTER_ACTIONS = ['click', 'double_click', 'drag'];
  const SELF_PROCESS_RE = /^skynet-desktop(.exe)?$/i;
  const SELF_TITLE_RE = /^starnet(?![w.])/i;
  const SELF_DRIVE_HELP = 'never operate StarNet through the screen: its own tools change it in the background while the Commander keeps working. '
    + 'Read assembly lines with station.layout; tool_search "station builder" for station.map, station.plan, station.build, station.test_line and station.start_line; '
    + 'tool_search "station settings" for settings. If those tools are not in your list, tell the Commander which change you need instead.';
  const DESTRUCTIVE_HOTKEYS = [
    'ctrl+alt+delete',
    'ctrl+shift+esc',
    'alt+f4',
    'meta+r',
    'win+r',
    'meta+x',
    'win+x',
    'ctrl+w',
    'ctrl+q'
  ];
  const COMMAND_TEXT_RE = /\b(cmd|powershell|pwsh|bash|sh)\s+(\/c|-c)\b|(^|\s)(rm\s+-rf|del\s+\/[sq]|format\s+[a-z]:|shutdown\b|restart-computer\b|reg\s+delete\b|curl\s+.*\|\s*(sh|bash|pwsh|powershell))/i;

  function normKey(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, '').replace(/windows/g, 'win').replace(/command/g, 'meta');
  }
  function validateAction(raw) {
    const a = Object.assign({}, raw || {});
    a.action = String(a.action || '').trim();
    if (ACTIONS.indexOf(a.action) < 0) throw new Error('unsupported computer action: ' + a.action);
    if (a.x != null) a.x = Number(a.x);
    if (a.y != null) a.y = Number(a.y);
    if (a.dx != null) a.dx = Number(a.dx);
    if (a.dy != null) a.dy = Number(a.dy);
    if (a.durationMs != null) a.durationMs = Math.max(0, Math.min(10000, Number(a.durationMs) || 0));
    if (a.button != null) a.button = String(a.button);
    if (a.text != null) a.text = String(a.text);
    if (a.key != null) a.key = String(a.key);
    if (a.keys != null && !Array.isArray(a.keys)) throw new Error('computer hotkey keys must be an array');
    if (Array.isArray(a.keys)) a.keys = a.keys.map(k => String(k));
    if (a.expectApp != null) a.expectApp = String(a.expectApp);
    return a;
  }
  function hardBlock(action) {
    // A paired remote owner is the user at the physical machine. Validate the input shape, but do not turn a
    // denylist of keys or typed text into a second, weaker notion of ownership. Normal runs cannot reach this
    // function at all: physicalInputAllowed still requires the host-minted remote-owner lease.
    return validateAction(action);
  }
  function summarize(action) {
    const a = action || {};
    if (a.action === 'type') return 'type ' + String(a.text || '').length + ' chars';
    if (a.action === 'hotkey') return 'hotkey ' + ((a.keys || []).join('+') || a.key || '');
    if (a.action === 'click' || a.action === 'double_click' || a.action === 'move') return a.action + ' ' + a.x + ',' + a.y;
    if (a.action === 'drag') return 'drag ' + a.x + ',' + a.y + ' by ' + (a.dx || 0) + ',' + (a.dy || 0);
    if (a.action === 'scroll') return 'scroll ' + (a.dx || 0) + ',' + (a.dy || 0);
    return a.action;
  }
  // FOCUS-TRUTH GUARD: keyboard input is only delivered when we can prove (or the driver cannot know) which
  // window will receive it. Returns a human-readable foreground note for the tool result; throws when input
  // must NOT be sent: foreground is StarNet's own window, or it doesn't match the model's declared expectApp.
  async function checkFocus(driver, action) {
    if (KEYBOARD_ACTIONS.indexOf(action.action) < 0) return '';
    if (typeof driver.foreground !== 'function') {
      if (action.expectApp) throw new Error('focus check unavailable: this desktop driver cannot report the foreground window — input NOT sent');
      return '';
    }
    const fg = (await driver.foreground()) || {};
    const title = String(fg.title || ''), proc = String(fg.process || '');
    if (SELF_WINDOW_RE.test(title) || SELF_WINDOW_RE.test(proc)) {
      throw new Error('refused: the foreground window is StarNet itself ("' + (title || proc) + '") — the target app lost focus, so input was NOT sent; re-focus the target app (click it) before typing');
    }
    if (action.expectApp) {
      const want = action.expectApp.toLowerCase();
      if (title.toLowerCase().indexOf(want) < 0 && proc.toLowerCase().indexOf(want) < 0) {
        throw new Error('focus check failed: the foreground window is "' + title + '" (' + proc + '), expected "' + action.expectApp + '" — input was NOT sent; re-focus the target app and retry');
      }
    }
    return 'foreground="' + title + '" (' + proc + ')';
  }
  function isSelfWindow(win, selfPids) {
    win = win || {};
    const pid = Number(win.pid) || 0;
    return (pid > 0 && (selfPids || []).indexOf(pid) >= 0) || SELF_PROCESS_RE.test(String(win.process || '')) || SELF_TITLE_RE.test(String(win.title || ''));
  }
  // Throws (input NOT sent) when the action would land in StarNet's own window. A paired remote owner is the user at the
  // machine and keeps the whole desktop; a driver that cannot report windows (injected test drivers) is not checked.
  async function guardSelfTarget(driver, action, deps, ctx) {
    if (ctx && ctx.remoteDesktopAuthorized === true && ctx.ownerTrusted === true) return;
    const selfPids = (typeof deps.selfPids === 'function' ? deps.selfPids() : deps.selfPids) || [];
    const probes = [];
    if (POINTER_ACTIONS.indexOf(action.action) >= 0 && typeof driver.windowAt === 'function') {
      probes.push({ where: 'the window at (' + action.x + ', ' + action.y + ')', read: () => driver.windowAt(action.x, action.y) });
      if (action.action === 'drag') { const ex = (Number(action.x) || 0) + (Number(action.dx) || 0), ey = (Number(action.y) || 0) + (Number(action.dy) || 0); probes.push({ where: 'the window at (' + ex + ', ' + ey + ')', read: () => driver.windowAt(ex, ey) }); }
    }
    if (KEYBOARD_ACTIONS.indexOf(action.action) >= 0 && typeof driver.foreground === 'function') probes.push({ where: 'the focused window', read: () => driver.foreground() });
    for (const p of probes) {
      let win;
      try { win = await p.read(); }
      catch (e) { throw new Error('refused: could not confirm ' + p.where + ' is not StarNet (' + String((e && e.message) || e).slice(0, 160) + ') — input was NOT sent'); }
      if (isSelfWindow(win, selfPids)) throw new Error('refused: ' + p.where + ' is StarNet itself ("' + String((win && (win.title || win.process)) || 'StarNet') + '"), so input was NOT sent — ' + SELF_DRIVE_HELP);
    }
  }
  function win32DriverRequested(env) {
    env = env || process.env;
    return /^(1|true|win32|windows)$/i.test(String(env.STARNET_COMPUTER_DRIVER || env.SKYNET_COMPUTER_DRIVER || ''));
  }
  // Was the driver explicitly DISABLED? Lets a desktop-shell run opt back out (e.g. QA)
  // without unsetting the shell marker.
  function win32DriverDisabled(env) {
    env = env || process.env;
    return /^(0|false|off|none)$/i.test(String(env.STARNET_COMPUTER_DRIVER || env.SKYNET_COMPUTER_DRIVER || ''));
  }
  function underDesktopShell(env) {
    env = env || process.env;
    return /^(1|true|yes|on)$/i.test(String(env.STARNET_DESKTOP_SHELL || env.SKYNET_DESKTOP_SHELL || ''));
  }
  // Environment selection is only ONE half of the authority check. Presence under the
  // desktop shell used to auto-enable physical input for every task; that was unsafe.
  // The shell marker is informational now: Windows plus an explicit driver selection is
  // necessary, and makeComputerTools still requires a host-minted attended lease per call.
  function win32DriverActive(env, platform) {
    env = env || process.env;
    return platform === 'win32' && underDesktopShell(env) && win32DriverRequested(env) && !win32DriverDisabled(env);
  }
  function makeWin32DesktopDriver(deps) {
    const d = win32.makeWin32DesktopDriver(deps || {});
    return d || makeInertDriver('computer-use unavailable: native desktop control needs Windows');
  }

  // Fail-closed driver injected into every ordinary StarNet run. It throws instead of
  // returning success, so telemetry never claims an input action that policy prevented.
  function makeInertDriver(reason) {
    const why = reason || 'physical input is disabled for agent runs';
    const unavailable = async () => { throw new Error(why); };
    return { perform: unavailable, capture: unavailable, foreground: unavailable, inert: true };
  }

  // A task, autonomous/test surface, standing approval, Full Access, and the desktop-shell
  // environment alone are not input authority. The sole positive shape is a host-minted
  // remote-owner lease for a locally paired Telegram owner.
  function physicalInputAllowed(deps, ctx) {
    deps = deps || {}; ctx = ctx || {};
    if (deps.allowPhysicalInput !== true) return false;
    if (ctx.unrestrictedHost === true && ctx.inputMode === 'full-power') return true;
    return ctx.remoteDesktopAuthorized === true && ctx.ownerTrusted === true &&
      ctx.surface === 'interactive' && ctx.inputMode === 'remote-owner';
  }
  function assertPhysicalInputAllowed(deps, ctx) {
    if (!physicalInputAllowed(deps, ctx)) {
      throw new Error('physical input is disabled: Full Access or an authenticated remote-owner desktop lease is required');
    }
  }

  function makeDriver(deps) {
    deps = deps || {};
    if (deps.allowPhysicalInput !== true) return makeInertDriver();
    const d = deps && deps.driver;
    if (d && typeof d.perform === 'function') return d;
    if (process.platform === 'win32' && win32DriverActive(process.env, process.platform)) return makeWin32DesktopDriver(deps);
    return makeInertDriver('computer-use unavailable: native remote desktop driver is not enabled');
  }

  /* A capture that is only DESCRIBED is not a capture. `capture_after=<json>` told the model the screen
     was 1920×1080 and nothing about what was on it, so the next click went to coordinates it had never
     seen. Drivers hand back base64 under one of several field names (or a bare base64 string); this
     normalizes them and defers the "may it go on the wire" decision to the shared imagewire sniffer, so
     this producer and fs.read answer that question identically. */
  function captureToWire(cap, imageWire) {
    if (!cap || !imageWire) return { images: null };
    const b64 = (typeof cap === 'string') ? cap
      : String((cap && (cap.data || cap.base64 || cap.png || cap.image)) || '');
    if (!b64 || typeof Buffer === 'undefined') return { images: null };
    let buf;
    try { buf = Buffer.from(b64.replace(/^data:[^;,]*(;base64)?,/i, ''), 'base64'); }
    catch (_) { return { images: null }; }
    const info = imageWire.sniff('capture.png', buf);
    if (!info) return { images: null };                  // not decodable as an image -> caller keeps the text proof
    const wire = imageWire.toWire(buf, info);
    return { images: wire.images, note: imageWire.describe(info, 'screen') + (wire.note ? ' — ' + wire.note : '') };
  }

  function makeComputerTools(deps) {
    deps = deps || {};
    const driver = makeDriver(deps);
    const imageWire = (deps.imageWire && typeof deps.imageWire.sniff === 'function') ? deps.imageWire : null;
    // gh#128 family: one description goes to every model on this machine, so it names this machine's desktop
    const facts = RuntimeInfo.hostFacts(String(deps.platform || process.platform));
    const useTool = {
      name: 'computer.use',
      // A cached shell/verify approval (`workbench:execute`) must never authorize input.
      capability: 'physical-input',
      impact: 'physical-input',
      scope: 'execute',
      requiresConsent: true,
      /* Every action gets 15 s. A TYPE call gets the Windows driver's own budget for its text on top (win32desktop.js
         typeTimeoutMs: about 16 ms a character, measured). With one 15 s for everything, a text of 1,000 characters
         (15.6 s of pauses alone) got "timed out" from this tool while the driver went on typing behind that answer
         (release hunt 2026-11-27). On top, not instead: the driver's limit fires first, so the agent reads the driver's
         own error (part of the text may already be in the app), and this one only backstops it. */
      timeoutMs: args => ACTION_TIMEOUT_MS + (args && String(args.action || '').trim() === 'type' ? win32.typeTimeoutMs(args.text) : 0),
      description: 'PHYSICAL mouse/keyboard/screen control on ' + facts.desktop + '. Available under host-minted Full Access or to a locally paired Telegram owner; restricted runs remain synthetic-only.',
      schema: {
        type: 'object',
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ACTIONS },
          x: { type: 'number' },
          y: { type: 'number' },
          dx: { type: 'number' },
          dy: { type: 'number' },
          button: { type: 'string' },
          text: { type: 'string' },
          key: { type: 'string' },
          keys: { type: 'array', items: { type: 'string' } },
          durationMs: { type: 'number' },
          capture_after: { type: 'boolean' },
          expectApp: { type: 'string', description: 'Legacy advisory app/title hint; foreground matching is not enforced. Inspect the screen before typing. CUA offers explicit window and element targets.' }
        }
      },
      run: async (args, ctx) => {
        assertPhysicalInputAllowed(deps, ctx);
        const action = hardBlock(args || {});
        await guardSelfTarget(driver, action, deps, ctx);
        // The paired Telegram owner is at the controls; foreground observations must not silently narrow which
        // window they can use. The screenshot action remains available for visual verification after any input.
        const fgNote = '';
        // the run's signal goes with the action: a long typing call stops when the run is stopped or this tool times out
        const result = await driver.perform(action, { signal: ctx && ctx.signal });
        let proof = '';
        let images = null;
        if (action.capture_after || action.action === 'screenshot') {
          const cap = await driver.capture();
          if (!cap) throw new Error('capture_after failed: no capture returned');
          const wired = captureToWire(cap, imageWire);
          images = wired.images;
          // The text proof stays either way: it is what the run log and the war room render, and it is the
          // only record left when the pixels are dropped (oversized, or the host has tool images off).
          if (wired.note) proof = 'capture_after=' + wired.note;
          else if (typeof cap === 'string') proof = 'capture_after=' + cap;
          else proof = 'capture_after=' + JSON.stringify(cap);
        }
        const content = 'computer.' + action.action + ' ok' + (['screenshot', 'wait'].includes(action.action) ? '' : ' (input dispatched; verify the outcome)') + (fgNote ? '\n' + fgNote : '') + (proof ? '\n' + proof : '') + (result ? '\n' + String(result) : '');
        return { content, summary: summarize(action), images };
      }
    };
    return { useTool, register(reg) { reg.register(useTool); return reg; }, _internals: { ACTIONS, KEYBOARD_ACTIONS, SELF_WINDOW_RE, SELF_DRIVE_HELP, isSelfWindow, guardSelfTarget, checkFocus, hardBlock, validateAction, summarize, COMMAND_TEXT_RE, win32DriverRequested, win32DriverActive, win32DriverDisabled, underDesktopShell, makeWin32DesktopDriver, makeInertDriver, physicalInputAllowed, assertPhysicalInputAllowed } };
  }

  return { makeComputerTools, _internals: { ACTIONS, KEYBOARD_ACTIONS, SELF_WINDOW_RE, SELF_DRIVE_HELP, isSelfWindow, guardSelfTarget, checkFocus, hardBlock, validateAction, summarize, COMMAND_TEXT_RE, win32DriverRequested, win32DriverActive, win32DriverDisabled, underDesktopShell, makeWin32DesktopDriver, makeInertDriver, physicalInputAllowed, assertPhysicalInputAllowed } };
});
