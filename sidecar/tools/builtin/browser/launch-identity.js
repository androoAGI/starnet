/* sidecar/tools/builtin/browser/launch-identity.js — Chrome binary discovery, launch/CDP identity,
   keyboard/editing plans, ephemeral port allocation, response/refusal wording, profile/process
   helpers, and the CdpClient WebSocket protocol wrapper. */
'use strict';

const P = require('node:path');
const OS = require('node:os');
const FS = require('node:fs');
const NET = require('node:net');
const CP = require('../../../child-env.js').guardChildProcess(require('node:child_process'));   // Chrome never inherits station secrets
const Egress = require('../../../net/safe-egress.js');   // the ONE outbound boundary: classifier, one DNS answer, pinned dial
const { note: failNote } = require('../../../failopen.js');

function playwrightChromes() {
  // ms-playwright caches live under per-user app data with a versioned dir name;
  // scan for them instead of pinning any machine-specific path or revision.
  // Each candidate is tagged headless:true when it is a chrome-headless-shell build
  // (those CANNOT run headed — a headed launch must skip them).
  const roots = [];
  if (process.env.LOCALAPPDATA) roots.push(P.join(process.env.LOCALAPPDATA, 'ms-playwright'));
  roots.push(P.join(OS.homedir(), '.cache', 'ms-playwright'));
  roots.push(P.join(OS.homedir(), 'Library', 'Caches', 'ms-playwright'));
  const out = [];
  for (const root of roots) {
    let dirs = [];
    try { dirs = FS.readdirSync(root); } catch (_) { continue; }
    for (const d of dirs.sort().reverse()) {
      if (/^chromium_headless_shell-\d+$/.test(d)) {
        out.push({ path: P.join(root, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'), headless: true });
        out.push({ path: P.join(root, d, 'chrome-headless-shell-linux', 'headless_shell'), headless: true });
      } else if (/^chromium-\d+$/.test(d)) {
        out.push({ path: P.join(root, d, 'chrome-win64', 'chrome.exe'), headless: false });
        out.push({ path: P.join(root, d, 'chrome-linux', 'chrome'), headless: false });
        out.push({ path: P.join(root, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'), headless: false });
      }
    }
  }
  return out;
}

// Candidate list, each tagged whether it is a headless-only binary. Env overrides and
// real installed browsers are full Chrome (can run headed or headless).
const CHROME_CANDIDATES = [
  process.env.STARNET_CHROME && { path: process.env.STARNET_CHROME, headless: false },
  process.env.SKYNET_CHROME && { path: process.env.SKYNET_CHROME, headless: false },
  ...playwrightChromes(),
  { path: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false },
  { path: 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', headless: false },
  process.env.LOCALAPPDATA && { path: P.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: false },
  { path: 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', headless: false },
  { path: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: false },
  process.env.LOCALAPPDATA && { path: P.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), headless: false },
  { path: '/usr/bin/google-chrome', headless: false },
  { path: '/usr/bin/google-chrome-stable', headless: false },
  { path: '/usr/bin/chromium-browser', headless: false },
  { path: '/usr/bin/chromium', headless: false },
  { path: '/snap/bin/chromium', headless: false },
  { path: '/usr/bin/microsoft-edge', headless: false },
  { path: '/usr/bin/brave-browser', headless: false },
  { path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: false },
  { path: P.join(OS.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'), headless: false },
  { path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', headless: false },
  { path: '/Applications/Chromium.app/Contents/MacOS/Chromium', headless: false },
  { path: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: false }
].filter(Boolean);

function normalizeBrowserLocale(value) {
  const raw = String(value || '').trim().replace(/_/g, '-');
  return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(raw) ? raw : 'en-US';
}

function hostBrowserLocale(deps) {
  if (deps && deps.locale) return normalizeBrowserLocale(deps.locale);
  try { return normalizeBrowserLocale(Intl.DateTimeFormat().resolvedOptions().locale); }
  catch (_) { return 'en-US'; }
}

function detectBrowserVersion(chromePath, deps) {
  const injected = String(deps && deps.browserVersion || '').trim();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(injected)) return injected;
  const run = deps && deps.spawnSync || CP.spawnSync;
  try {
    const out = run(chromePath, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const text = String(out && (out.stdout || out.stderr) || '');
    const hit = text.match(/(\d+\.\d+\.\d+\.\d+)/);
    if (hit) return hit[1];
  } catch (e) { failNote('browser.detect-version', e); }
  // GUI Chrome on Windows commonly detaches without writing `--version` to stdout. FileVersion is
  // the same installed-binary fact and does not require launching a browser window.
  if (String(deps && deps.platform || process.platform) === 'win32' && chromePath) {
    try {
      const ps = deps && deps.powerShellPath || 'powershell.exe';
      const literal = String(chromePath).replace(/'/g, "''");
      const out = run(ps, ['-NoProfile', '-NonInteractive', '-Command',
        "(Get-Item -LiteralPath '" + literal + "').VersionInfo.ProductVersion"],
      { encoding: 'utf8', windowsHide: true, timeout: 3000 });
      const hit = String(out && (out.stdout || out.stderr) || '').match(/(\d+\.\d+\.\d+\.\d+)/);
      if (hit) return hit[1];
    } catch (e) { failNote('browser.detect-version.win32', e); }
  }
  return '';
}

function makeLaunchIdentity(chromePath, deps) {
  deps = deps || {};
  const locale = hostBrowserLocale(deps);
  const version = detectBrowserVersion(chromePath, deps);
  if (!version) return { locale, version: '', userAgent: '' };
  const platform = String(deps.platform || process.platform);
  const arch = String(deps.arch || process.arch);
  let osToken = 'X11; Linux ' + (arch === 'arm64' ? 'aarch64' : 'x86_64');
  if (platform === 'win32') osToken = 'Windows NT 10.0; Win64; x64';
  else if (platform === 'darwin') osToken = 'Macintosh; Intel Mac OS X 10_15_7';
  return {
    locale, version,
    userAgent: 'Mozilla/5.0 (' + osToken + ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + version + ' Safari/537.36'
  };
}

function browserVersionFrom(value) {
  const hit = String(value || '').match(/(?:Headless)?Chrome\/(\d+\.\d+\.\d+\.\d+)|\b(\d+\.\d+\.\d+\.\d+)\b/);
  return hit ? (hit[1] || hit[2]) : '';
}

function cleanBrandRows(rows, version, full) {
  const major = String(version || '').split('.')[0];
  const out = [], seen = new Set();
  for (const row of (Array.isArray(rows) ? rows : [])) {
    let brand = String(row && row.brand || '');
    if (!brand) continue;
    if (/headlesschrome/i.test(brand)) brand = 'Chromium';
    if (seen.has(brand)) continue;
    seen.add(brand);
    out.push({ brand, version: brand === 'Chromium' ? (full ? version : major) : String(row.version || '') });
  }
  if (!seen.has('Chromium')) out.unshift({ brand: 'Chromium', version: full ? version : major });
  return out;
}

/* Build one CDP-owned identity from the browser's OWN pre-navigation Client Hints, changing only
   the headless product label and matching the UA version. This avoids the worse failure modes of
   hand-invented fingerprint tables: blank high-entropy hints, a Windows UA paired with Linux hints,
   or a Chrome/149 UA paired with HeadlessChrome/149 brands. */
function makeCdpIdentity(browserInfo, natural, deps) {
  natural = natural || {};
  const hints = natural.hints || {};
  const version = browserVersionFrom(browserInfo && (browserInfo.product || browserInfo.userAgent)) ||
    browserVersionFrom(natural.ua) || detectBrowserVersion(deps && deps.chromePath, deps);
  if (!version) return null;
  const launch = makeLaunchIdentity(deps && deps.chromePath || '', Object.assign({}, deps, { browserVersion: version }));
  const nativeUa = String(natural.ua || '');
  // Preserve the browser family and its native OS token (notably Edge's trailing Edg/* token);
  // replace only Chromium's headless product component with the connected engine version.
  const userAgent = /(?:HeadlessChrome|Chrome)\/\d+(?:\.\d+){0,3}/.test(nativeUa)
    ? nativeUa.replace(/(?:HeadlessChrome|Chrome)\/\d+(?:\.\d+){0,3}/, 'Chrome/' + version)
    : launch.userAgent;
  return {
    userAgent,
    platform: natural.platform || (String(deps && deps.platform || process.platform) === 'win32' ? 'Win32' : ''),
    userAgentMetadata: {
      brands: cleanBrandRows(hints.brands, version, false),
      fullVersionList: cleanBrandRows(hints.fullVersionList, version, true),
      fullVersion: version,
      platform: String(hints.platform || ''),
      platformVersion: String(hints.platformVersion || ''),
      architecture: String(hints.architecture || ''),
      model: String(hints.model || ''),
      mobile: hints.mobile === true,
      bitness: String(hints.bitness || ''),
      wow64: hints.wow64 === true
    }
  };
}

/* A private, per-run CDP endpoint plus an explicit automation-signal override.
   `--remote-debugging-port=0` asks Chromium to pick the port, but Chromium's
   content/child/runtime_features.cc special-cases port 0 and calls
   WebRuntimeFeatures::EnableAutomationControlled(true). A non-zero private port avoids that
   specific trigger and prevents cross-run attachment, but the real-browser gauntlet proved current
   headless Chromium can still expose navigator.webdriver. Station-launched browsers therefore also
   disable the AutomationControlled Blink feature. Attached Commander-owned Chrome is never launched
   or modified here. We allocate the private endpoint ourselves: bind 127.0.0.1:0, keep whatever the
   OS hands us, release it, and pass that number to Chromium. */
function allocateEphemeralPort() {
  return new Promise((resolve, reject) => {
    let srv;
    try { srv = NET.createServer(); } catch (e) { reject(e); return; }
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && addr.port;
      srv.close(() => {
        if (Number.isInteger(port) && port > 0 && port < 65536) resolve(port);
        else reject(new Error('could not allocate a private CDP port'));
      });
    });
  });
}

function clamp(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n).trimEnd() + ' ...' : s; }

/* Render the main document's real HTTP outcome for the agent. A non-2xx is NOT an error the tool
   throws on — the page may still be worth reading — but the agent must be told, or it will report an
   error page's contents as the answer. A driver that cannot observe the network says nothing. */
function describeResponse(r) {
  if (!r) return { text: '', summary: '' };
  if (r.failure) return { text: ' — REQUEST FAILED (' + r.failure + ')', summary: ' (failed)' };
  const code = Number(r.status) || 0;
  if (!code) return { text: '', summary: '' };
  if (code >= 200 && code < 300) return { text: ' (HTTP ' + code + ')', summary: ' ' + code };
  return { text: ' — HTTP ' + code + (r.statusText ? ' ' + r.statusText : '') +
           ' (the page below is the server\'s error response, not the content you asked for)', summary: ' ' + code };
}

/* The proxy's refusal behind a tunnel failure: the one for the host this navigation asked for, else the latest (a
   redirect hop, e.g. etsy.com -> www.etsy.com, is refused under ITS name). */
function pickRefusal(list, url) {
  if (!Array.isArray(list) || !list.length) return null;
  let want = '';
  try { want = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch (e) { failNote('browser.refusal.host', e); }
  for (let i = list.length - 1; i >= 0; i--) if (list[i] && list[i].host === want) return list[i];
  return list[list.length - 1];
}

/* What the refusal means on THIS computer, in words a user can act on. The private-address case is the common one:
   a DNS filter (Pi-hole, AdGuard, NextDNS, router parental controls), a VPN, a security app or the hosts file answers
   0.0.0.0 / a private address for a name. A browser with its own secure DNS (DoH) skips that resolver, which is why
   the same site can open in the user's everyday browser. A lookup or dial failure may be passing: the session's one
   retry for NAVIGATION_FAILED covers it. */
function explainRefusal(r) {
  const reason = String((r && r.reason) || 'refused');
  const host = String((r && r.host) || 'the site');
  const priv = /resolves to private address (\S+)/.exec(reason);
  // the DNS-filter exit lives with the boundary now (web_fetch and web_request say it too), in the browser's voice here
  if (priv) return { code: 'NETWORK_REFUSED', text: Egress.privateAnswerExit(host, priv[1], 'browser') };
  if (/ENOTFOUND|EAI_AGAIN|ESERVFAIL|ETIMEOUT|ECONNREFUSED.*53|getaddrinfo|no verified DNS address/i.test(reason)) {
    return { code: 'NAVIGATION_FAILED', text: 'this computer could not look up ' + host + ' (' + reason + '). Its DNS did not answer for that name; ' +
      'if it keeps failing, check this computer\'s DNS or VPN settings.' };
  }
  if (r && r.code === 'DIAL_FAILED') {
    const every = /^could not reach any of /.test(reason);
    return { code: 'NAVIGATION_FAILED', text: reason + ' from this computer: ' + (every ? 'every address its DNS gave was tried and none answered' : 'the address was found but did not answer') +
      '. A firewall, VPN or security app may be blocking StarNet\'s connection to ' + host + '.' };
  }
  return { code: 'NETWORK_REFUSED', text: 'StarNet\'s browser safety check refused it: ' + reason };
}

// Resolve a Chrome binary. Always prefer a full browser: headless-shell exposes a materially
// different browser surface (no plugins/window.chrome and HeadlessChrome Client Hints) even when
// its legacy UA is overridden. A shell remains a compatibility fallback when no full build exists.
// Returns { path, headless } where headless=true means a visible window is impossible.
/* The Chromium StarNet downloaded itself (sidecar/browser-install.js) for a computer with no Chrome, Edge or
   Chromium installed. The composition root registers the finder; it is used only when nothing installed exists. */
let extraChrome = () => null;
function setExtraChrome(fn) { extraChrome = typeof fn === 'function' ? fn : () => null; }
function getExtraChrome() { return extraChrome; }

/* macOS EDITING SHORTCUTS (2026-10-01, proving the Mac). On a Mac, Chrome runs Cmd+A/C/X/Z, Cmd/Option+arrows and
   their deletes in the BROWSER process (AppKit key bindings), which a CDP key event never reaches — Cmd+A would
   select nothing and Cmd+Z undo nothing in the station browser. CDP's `commands` names the editing command instead
   (what Puppeteer does on macOS). Elsewhere Blink runs those shortcuts itself from the key event: nothing is added. */
const MAC_META_COMMANDS = { a: 'SelectAll', c: 'Copy', x: 'Cut', ArrowLeft: 'MoveToBeginningOfLine', ArrowRight: 'MoveToEndOfLine',
  ArrowUp: 'MoveToBeginningOfDocument', ArrowDown: 'MoveToEndOfDocument', Backspace: 'DeleteToBeginningOfLine' };
const MAC_ALT_COMMANDS = { ArrowLeft: 'MoveWordLeft', ArrowRight: 'MoveWordRight', Backspace: 'DeleteWordBackward', Delete: 'DeleteWordForward' };
function macEditingCommands(ev, platform) {
  if ((platform || process.platform) !== 'darwin' || !ev || ev.type !== 'key' || ev.action === 'up') return null;
  const m = Number(ev.modifiers) || 0, alt = m & 1, ctrl = m & 2, meta = m & 4, shift = m & 8;
  const k = String(ev.key || ''), key = k.length === 1 ? k.toLowerCase() : k;
  const moves = /^(Arrow|Backspace|Delete)/.test(k);
  let cmd = null;
  if (meta && !ctrl && !alt) cmd = key === 'z' ? (shift ? 'Redo' : 'Undo') : (MAC_META_COMMANDS[key] || null);
  else if (alt && !ctrl && !meta) cmd = MAC_ALT_COMMANDS[k] || null;
  if (!cmd) return null;
  if (shift && moves && /^Move/.test(cmd)) cmd += 'AndModifySelection';
  return [cmd];
}

/* REAL KEY PRESSES (plan 2.3b, 2026-11-30). browser.press used to send a keyDown/keyUp pair carrying only `key`:
   no keyCode, no text, no modifiers. Blink runs its default key actions from the virtual key code and the
   character, so Enter never submitted a form or broke a textarea line, Tab never moved focus, Backspace deleted
   nothing, and "Control+A" was a key named "Control+A" — every one answered "pressed" and did nothing. This turns
   the agent's key name into the events a real keyboard sends (US layout, what Puppeteer and Playwright model):
   each held modifier goes down first, the key carries key/code/windowsVirtualKeyCode and, when it types, its
   text; then everything comes up in reverse. Pure: the platform is passed in. */
const PRESS_MODIFIERS = {
  alt: { name: 'Alt', bit: 1, code: 'AltLeft', vk: 18 }, option: { name: 'Alt', bit: 1, code: 'AltLeft', vk: 18 },
  control: { name: 'Control', bit: 2, code: 'ControlLeft', vk: 17 }, ctrl: { name: 'Control', bit: 2, code: 'ControlLeft', vk: 17 },
  meta: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 }, cmd: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 },
  command: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 }, win: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 },
  shift: { name: 'Shift', bit: 8, code: 'ShiftLeft', vk: 16 }
};
// Control on Windows/Linux, Cmd on a Mac: the "select all / copy / undo" modifier wherever the browser runs
const PRESS_PLATFORM_MOD = { controlormeta: 1, cmdorctrl: 1, commandorcontrol: 1, mod: 1 };
const PRESS_NAMED = {};
[['Enter', 'Enter', 13, '\r'], ['Tab', 'Tab', 9], ['Backspace', 'Backspace', 8], ['Escape', 'Escape', 27], ['Delete', 'Delete', 46],
  ['Insert', 'Insert', 45], ['Home', 'Home', 36], ['End', 'End', 35], ['PageUp', 'PageUp', 33], ['PageDown', 'PageDown', 34],
  ['ArrowLeft', 'ArrowLeft', 37], ['ArrowUp', 'ArrowUp', 38], ['ArrowRight', 'ArrowRight', 39], ['ArrowDown', 'ArrowDown', 40],
  [' ', 'Space', 32, ' '], ['CapsLock', 'CapsLock', 20], ['ContextMenu', 'ContextMenu', 93]]
  .forEach(([key, code, vk, text]) => { PRESS_NAMED[key.toLowerCase()] = { key, code, vk, text: text || '' }; });
for (let i = 1; i <= 12; i++) PRESS_NAMED['f' + i] = { key: 'F' + i, code: 'F' + i, vk: 111 + i, text: '' };
Object.entries({ esc: 'escape', return: 'enter', del: 'delete', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright',
  space: ' ', spacebar: ' ', pgup: 'pageup', pgdn: 'pagedown', ins: 'insert' }).forEach(([a, k]) => { PRESS_NAMED[a] = PRESS_NAMED[k]; });
// US-layout printable keys: [unshifted, shifted, code, windowsVirtualKeyCode]
const PRESS_PRINTABLE = {};
[['1', '!', 'Digit1', 49], ['2', '@', 'Digit2', 50], ['3', '#', 'Digit3', 51], ['4', '$', 'Digit4', 52], ['5', '%', 'Digit5', 53],
  ['6', '^', 'Digit6', 54], ['7', '&', 'Digit7', 55], ['8', '*', 'Digit8', 56], ['9', '(', 'Digit9', 57], ['0', ')', 'Digit0', 48],
  ['-', '_', 'Minus', 189], ['=', '+', 'Equal', 187], ['[', '{', 'BracketLeft', 219], [']', '}', 'BracketRight', 221],
  [String.fromCharCode(92), '|', 'Backslash', 220], [';', ':', 'Semicolon', 186], ["'", '"', 'Quote', 222], [',', '<', 'Comma', 188],
  ['.', '>', 'Period', 190], ['/', '?', 'Slash', 191], ['`', '~', 'Backquote', 192]]
  .forEach(([lo, hi, code, vk]) => { PRESS_PRINTABLE[lo] = { lo, hi, code, vk, shifted: false }; PRESS_PRINTABLE[hi] = { lo, hi, code, vk, shifted: true }; });
for (let i = 0; i < 26; i++) {
  const lo = String.fromCharCode(97 + i), hi = lo.toUpperCase(), row = { lo, hi, code: 'Key' + hi, vk: 65 + i };
  PRESS_PRINTABLE[lo] = Object.assign({ shifted: false }, row); PRESS_PRINTABLE[hi] = Object.assign({ shifted: true }, row);
}
/* "Enter", "Shift+Tab", "Control+A", "ctrl+shift+z", "Meta+ArrowLeft", "ControlOrMeta+a", "a", "@", "é".
   -> { ok: true, label, modifiers, downs: [CDP params...], ups: [...] } or { ok: false, reason }. */
function pressPlan(spec, platform) {
  platform = String(platform || process.platform);
  const raw = String(spec == null ? '' : spec);
  if (!raw.length) return { ok: false, reason: 'no key was named' };
  // "+" and "Control++" name the plus key itself
  let parts = raw === '+' ? ['+'] : /.\+\+$/.test(raw) ? raw.slice(0, -2).split('+').concat(['+']) : raw.split('+');
  parts = parts.map(p => p.trim() || p);   // "Control + A" reads as Control+A; a lone " " stays the space key
  if (parts.some(p => p === '')) return { ok: false, reason: '"' + raw + '" is not a key or a chord of keys' };
  const mods = [];
  let bits = 0;
  for (const p of parts.slice(0, -1)) {
    let m = PRESS_MODIFIERS[p.toLowerCase()];
    if (!m && PRESS_PLATFORM_MOD[p.toLowerCase()]) m = platform === 'darwin' ? PRESS_MODIFIERS.meta : PRESS_MODIFIERS.control;
    if (!m) return { ok: false, reason: '"' + p + '" in "' + raw + '" is not a modifier (use Control, Shift, Alt or Meta)' };
    if (bits & m.bit) continue;
    bits |= m.bit; mods.push(m);
  }
  const last = parts[parts.length - 1], lower = last.toLowerCase();
  let k;
  const named = last.length > 1 ? PRESS_NAMED[lower] : (last === ' ' ? PRESS_NAMED[' '] : null);
  const lone = last.length > 1 ? (PRESS_MODIFIERS[lower] || (PRESS_PLATFORM_MOD[lower] ? (platform === 'darwin' ? PRESS_MODIFIERS.meta : PRESS_MODIFIERS.control) : null)) : null;
  if (named) k = { key: named.key, code: named.code, vk: named.vk, text: named.text };
  else if (lone) {
    // a modifier pressed alone ("Shift"): it goes down and up on its own
    if (!(bits & lone.bit)) { bits |= lone.bit; mods.push(lone); }
    k = null;
  } else if (Array.from(last).length === 1) {
    const row = PRESS_PRINTABLE[last];
    if (row) {
      // with a modifier a letter is named by the key it sits on ("Control+A" is Ctrl + the A key); Shift picks its case
      const shift = !!(bits & 8) || (mods.length === 0 && row.shifted);
      const ch = mods.length === 0 || !/^[a-z]$/i.test(last) ? last : (shift ? row.hi : row.lo);
      k = { key: ch, code: row.code, vk: row.vk, text: ch };
    } else k = { key: last, code: '', vk: 0, text: last };   // a character off the US layout (é, ß, 😀): typed as itself
  } else return { ok: false, reason: '"' + last + '" is not a key name (for example Enter, Tab, Escape, Backspace, ArrowDown, F5, a, or a chord such as Control+A)' };
  // any modifier but Shift turns a typing key into a shortcut: no character is typed (what a real keyboard does)
  if (k && (bits & ~8)) k.text = '';
  const downs = [], ups = [];
  let held = 0;
  for (const m of mods) {
    held |= m.bit;
    downs.push({ type: 'rawKeyDown', key: m.name, code: m.code, windowsVirtualKeyCode: m.vk, nativeVirtualKeyCode: m.vk, modifiers: held, location: 1 });
  }
  if (k) {
    const ev = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: bits };
    const commands = macEditingCommands({ type: 'key', action: 'down', key: k.key, modifiers: bits }, platform);
    const down = Object.assign({ type: k.text ? 'keyDown' : 'rawKeyDown' }, k.text ? { text: k.text, unmodifiedText: k.text } : {}, ev);
    if (commands) down.commands = commands;
    downs.push(down);
    ups.push(Object.assign({ type: 'keyUp' }, ev));
  }
  for (let i = mods.length - 1; i >= 0; i--) {
    held &= ~mods[i].bit;
    ups.push({ type: 'keyUp', key: mods[i].name, code: mods[i].code, windowsVirtualKeyCode: mods[i].vk, nativeVirtualKeyCode: mods[i].vk, modifiers: held, location: 1 });
  }
  const label = mods.map(m => m.name).concat(k ? [k.key === ' ' ? 'Space' : k.key] : []).join('+');
  return { ok: true, label, modifiers: bits, downs, ups };
}

/* WHO HOLDS THIS PROFILE (macOS / Linux). A running Chromium marks its user-data-dir with a SingletonLock symlink
   whose target is "<hostname>-<pid>". A second Chromium started on that profile while the owner is still alive hands
   its command line to the owner and exits ("exited before CDP ownership"). Returns the owner's pid when it is THIS
   machine's and still alive, else null (no lock, a stale lock, or another host's). Pure: every effect is injected. */
function profileOwnerPid(o) {
  o = o || {};
  let target;
  try { target = String((o.readlink || FS.readlinkSync)(P.join(String(o.dir || ''), 'SingletonLock'))); } catch (_) { return null; }
  const m = /^(.*)-(\d+)$/.exec(target);
  if (!m) return null;
  if (m[1] !== (o.hostname || OS.hostname())) return null;
  const pid = Number(m[2]);
  try { (o.alive || (p => process.kill(p, 0)))(pid); return pid; } catch (_) { return null; }
}

/* LINUX + THE DOWNLOADED BROWSER (release review 2026-09-30). Chrome for Testing has no setuid sandbox helper and no
   AppArmor profile; on Ubuntu 23.10+ / 24.04 (kernel.apparmor_restrict_unprivileged_userns = 1) it aborts with
   "No usable sandbox!". An INSTALLED Chrome/Chromium ships the profile that lets it sandbox, so it is never
   affected. Only in that exact case — our own download, on Linux, with the restriction on — the browser starts with
   --no-sandbox (what Playwright does for its bundled Chromium); every other case keeps Chrome's sandbox. */
function needsNoSandbox(o) {
  o = o || {};
  if ((o.platform || process.platform) !== 'linux' || !o.chromePath) return false;
  let own = null; try { own = o.ownChrome !== undefined ? o.ownChrome : extraChrome(); } catch (_) { own = null; }
  if (!own || P.resolve(String(own)) !== P.resolve(String(o.chromePath))) return false;
  try {
    const read = o.readFile || (p => FS.readFileSync(p, 'utf8'));
    return String(read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns')).trim() === '1';
  } catch (_) { return false; }   // no such setting: user namespaces are not restricted, the sandbox works
}

function resolveChrome(wantHeaded, existsSync) {
  existsSync = existsSync || FS.existsSync;
  const exists = (c) => { try { return existsSync(c.path); } catch (_) { return false; } };
  /* A WINDOW THE COMMANDER USES is their own installed Chrome / Edge / Chromium first — a Playwright test build shows
     "Chrome for Testing" banners and is what sign-in pages trust least. Headless work keeps the old order. */
  if (wantHeaded) for (const c of CHROME_CANDIDATES) { if (!c.headless && !/ms-playwright/.test(c.path) && exists(c)) return { path: c.path, headless: false }; }
  for (const c of CHROME_CANDIDATES) { if (!c.headless && exists(c)) return { path: c.path, headless: false }; }
  let own = null; try { own = extraChrome(); } catch (e) { failNote('browser.extra-chrome', e); }
  if (own && exists({ path: own })) return { path: own, headless: false };
  for (const c of CHROME_CANDIDATES) { if (c.headless && exists(c)) return { path: c.path, headless: true }; }
  return null;
}

// Back-compat shim (tests/other callers): return just the path of the first existing binary.
function findChrome(existsSync) {
  const r = resolveChrome(false, existsSync);
  return r ? r.path : '';
}

class CdpClient {
  constructor(ws, timeoutMs) {
    this.ws = ws;
    this.timeoutMs = timeoutMs || 15000;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    /* A DEAD BROWSER ANSWERS NOTHING. When Chromium exits (the station window closed, a crash) its socket closes,
       and every command in flight used to sit out its whole timeout — and every later command went into a dead
       socket and did the same (measured: 15 s per call after the station window was closed). Now the close fails
       them at once, and `closed` lets the driver report itself dead so the session starts a fresh browser. */
    this.closed = false;
    const gone = () => {
      if (this.closed) return;
      this.closed = true;
      for (const [id, p] of this.pending) { this.pending.delete(id); if (p.timer) clearTimeout(p.timer); p.reject(new Error('CDP connection closed: the browser went away')); }
    };
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);
    ws.addEventListener('message', e => {
      let m; try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        if (p.timer) clearTimeout(p.timer);
        m.error ? p.reject(new Error(m.error.message || 'CDP error')) : p.resolve(m.result || {});
      } else if (m.method) {
        const hs = this.handlers.get(m.method) || [];
        // The sessionId rides along as a second argument: a handler that must REPLY to an event
        // (Fetch.requestPaused) has to answer on the session the event came from, not the active one.
        for (const h of hs) { try { h(m.params || {}, m.sessionId); } catch (err) { failNote('browser.cdp.handler', err); } }
      }
    });
  }
  // `timeoutMs` overrides the client default for ONE call. Navigation needs a much larger budget than an
  // ordinary command: Page.navigate does not resolve until the navigation COMMITS, so a slow origin, a
  // redirect chain, or an anti-bot challenge can legitimately outlast a budget sized for Runtime.evaluate.
  send(method, params, sessionId, timeoutMs) {
    const id = ++this.id;
    const budget = timeoutMs || this.timeoutMs;
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error('CDP connection closed: the browser went away')); return; }
      const timer = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, budget);
      if (timer && typeof timer.unref === 'function') timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      const message = { id, method, params: params || {} };
      if (sessionId) message.sessionId = sessionId;
      try { this.ws.send(JSON.stringify(message)); }
      catch (e) { this.pending.delete(id); clearTimeout(timer); reject(new Error('CDP connection closed: ' + ((e && e.message) || e))); }
    });
  }
  on(method, fn) {
    const hs = this.handlers.get(method) || [];
    hs.push(fn); this.handlers.set(method, hs);
  }
  close() { try { this.ws.close(); } catch (e) { failNote('browser.cdp.close', e); } }
}

// End a Chromium WE started together with its helper processes — instant, no process-table scan (that scan took
// >15 s on a starved machine). Windows needs /T for the tree; elsewhere the group dies with the browser.
/* ASYNCHRONOUS (release review 2026-09-30): taskkill (≤10 s) and the PowerShell profile sweep (≤15 s, measured >15 s
   on a starved box) ran as synchronous child calls on the retry / revive / profile-wait paths — exactly when the
   machine is starved — freezing every request and stream of the station for their whole run. */
function runQuiet(cmd, args, timeout) {
  return new Promise((resolve, reject) => {
    CP.execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, err => (err ? reject(err) : resolve()));
  });
}

async function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') await runQuiet('taskkill', ['/T', '/F', '/PID', String(pid)], 10000);
    else process.kill(pid, 'SIGKILL');
  } catch (e) {
    if (e && (e.code === 128 || e.status === 128 || e.code === 'ESRCH')) return;   // 128/ESRCH: already gone
    failNote('browser.kill-tree', e);
    /* Measured 2026-09-30: `taskkill /T /F` can fail part-way through Chromium's tree (a helper exiting under it) and
       leave the BROWSER process itself running — the profile stays locked and close() reports a stuck browser.
       End the browser process directly; its helpers exit with it. */
    try { process.kill(pid, 'SIGKILL'); } catch (e2) { if (!(e2 && e2.code === 'ESRCH')) failNote('browser.kill-tree.direct', e2); }
  }
}

async function killProfileOrphans(dir, isRealSpawn) {
  if (!isRealSpawn || !dir) return;   // a test rig's fake spawn owns no real processes
  const needle = String(dir).replace(/\\/g, '/');
  try {
    if (process.platform === 'win32') {
      const esc = needle.replace(/'/g, "''");
      const ps = "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Replace('\\','/') -like '*--user-data-dir=" + esc + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
      await runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 15000);
    } else {
      await runQuiet('pkill', ['-f', '--', '--user-data-dir=' + needle], 5000);
    }
  } catch (e) { if (!(e && (e.code === 1 || e.status === 1))) failNote('browser.launch-retry.orphans', e); }   // pkill exits 1 when nothing matched
}

/* NEVER START ON A PROFILE ANOTHER CHROMIUM STILL HOLDS. Measured 2026-09-30, Andrew's "go to github so i can
   sign in": browser.login relaunches hidden → visible on the SAME profile; the visible one started while the
   hidden one's processes were still letting go, handed off to them and exited — four times — and GitHub never
   opened. On Windows a running Chromium holds `lockfile` in its user-data-dir; it can be removed only once every
   process on the profile is gone. Wait for that (cheap when already free), and if it is still held after ~8 s,
   end whatever runs on this profile (ours by construction) and go. POSIX uses a SingletonLock symlink that a
   dead owner does not pin, so this is Windows-only. */
async function waitProfileFree(dir, deps, isRealSpawn, sleep) {
  if (!dir) return true;
  if ((deps.platform || process.platform) !== 'win32') {
    /* macOS / Linux: the SingletonLock symlink names the owner. Wait while that owner is alive (a closed window's
       Chromium lingers for seconds), then end what is left on this profile — same rule as the Windows lockfile. */
    for (let waited = 0; waited <= 8000; waited += 200) {
      if (!profileOwnerPid({ dir, readlink: deps.readlinkSync, hostname: deps.hostname, alive: deps.pidAlive })) return true;
      await sleep(200);
    }
    failNote('browser.profile-free', new Error('profile still held after 8 s: ending its processes'));
    await killProfileOrphans(dir, isRealSpawn);
    await sleep(600);
    return false;
  }
  const lock = P.join(dir, 'lockfile');
  for (let waited = 0; waited <= 8000; waited += 200) {
    try { if (!FS.existsSync(lock)) return true; FS.rmSync(lock, { force: true }); return true; }
    catch (e) { if (!/^(EBUSY|EPERM|EACCES)$/.test(String((e && e.code) || ''))) { failNote('browser.profile-free', e); return true; } }
    await sleep(200);
  }
  failNote('browser.profile-free', new Error('profile still held after 8 s: ending its processes'));
  await killProfileOrphans(dir, isRealSpawn);
  await sleep(600);
  return false;
}

function buildChromeLaunchArgs(opts) {
  const args = ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + opts.launchPort, '--window-size=1440,900',
    '--user-data-dir=' + opts.profileDir];
  if (opts.networkProxy) args.push('--proxy-server=http://127.0.0.1:' + opts.networkProxy.port,
    '--proxy-bypass-list=<-loopback>');
  if (needsNoSandbox({ chromePath: opts.chromePath })) {
    args.push('--no-sandbox');
    failNote('browser.no-sandbox', new Error('downloaded Chromium on a Linux host that restricts user namespaces: running without the Chromium sandbox'));
  }
  args.push('--lang=' + hostBrowserLocale(opts.deps));
  if (opts.headed) {
    // Visible window the user can watch (and hear — no --mute-audio in headed mode). No --new-window: on a profile
    // whose last Chrome did not exit cleanly (the window was closed hard, or it crashed) it made Chrome open a second
    // tab beside its startup one, and the driver could bind to the tab that then went away — its first command hung
    // for a full CDP timeout (measured: 2 of 3 relaunches stalled 15 s). Only a crash bubble is disabled on top.
    args.push('--hide-crash-restore-bubble');
    /* A COVERED WINDOW MUST KEEP DRAWING. Measured 2026-09-30 in the desktop app: StarNet's own window sits on top of
       the station's Chrome window, Chrome's native occlusion tracking decides nobody can see it and stops painting,
       and the in-app BROWSER view froze on the old page (0 frames/s) while the agent kept browsing. The BROWSER
       window IS somebody watching, so a covered station window keeps rendering. Only the two flags that fix that:
       background TABS keep Chrome's normal throttling (renderer backgrounding and timer throttling stay ON), so a
       page left animating in another tab does not drain a laptop for hours (release review 2026-09-30). */
    // macOS has its OWN occlusion checker, gated by the MacWebContentsOcclusion feature (read from Chromium's
    // content/app_shim_remote_cocoa/web_contents_occlusion_checker_mac.mm, 2026-10-01): turned off by name too.
    args.push('--disable-features=CalculateNativeWinOcclusion,MacWebContentsOcclusion', '--disable-backgrounding-occluded-windows');
  } else {
    args.push('--headless=new', '--hide-scrollbars', '--mute-audio');
  }
  args.push('about:blank');
  return args;
}

module.exports = {
  CP,
  playwrightChromes,
  CHROME_CANDIDATES,
  normalizeBrowserLocale,
  hostBrowserLocale,
  detectBrowserVersion,
  makeLaunchIdentity,
  browserVersionFrom,
  cleanBrandRows,
  makeCdpIdentity,
  allocateEphemeralPort,
  clamp,
  describeResponse,
  pickRefusal,
  explainRefusal,
  setExtraChrome,
  getExtraChrome,
  macEditingCommands,
  pressPlan,
  profileOwnerPid,
  needsNoSandbox,
  resolveChrome,
  findChrome,
  CdpClient,
  runQuiet,
  killTree,
  killProfileOrphans,
  waitProfileFree,
  buildChromeLaunchArgs
};
