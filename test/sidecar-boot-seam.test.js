'use strict';
/* node test/sidecar-boot-seam.test.js — Slice B: requiring sidecar/index.js is boot-free with STARNET_SIDECAR_NO_BOOT=1.
   Before Slice B, require('../sidecar/index.js') always called server.listen(PORT) and armed boot hooks,
   making unit-importing sidecar/index.js bind a real port and leak open handles. Now startSidecar() is skipped
   when STARNET_SIDECAR_NO_BOOT=1 (while preserving wrapper-host fault-injection compatibility), and exports
   expose { startSidecar, server, ROUTES, dispatchRoute }. */
const A = require('./_assert.js');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-boot-seam-'));
const ws = path.join(tmp, 'ws');
const prof = path.join(tmp, 'profile');
fs.mkdirSync(ws, { recursive: true });
fs.mkdirSync(prof, { recursive: true });

try {
  const script = [
    'const idx = require(' + JSON.stringify(path.join(ROOT, 'sidecar', 'index.js')) + ');',
    'const out = {',
    '  hasStart: typeof idx.startSidecar === "function",',
    '  hasDispatch: typeof idx.dispatchRoute === "function",',
    '  hasServer: !!(idx.server && typeof idx.server.listen === "function"),',
    '  listening: !!(idx.server && idx.server.listening),',
    '  routeCount: Array.isArray(idx.ROUTES) ? idx.ROUTES.length : 0',
    '};',
    'process.stdout.write("BOOT_SEAM_JSON=" + JSON.stringify(out) + "\\n");'
  ].join('\n');

  const env = Object.assign({}, process.env, {
    STARNET_SIDECAR_NO_BOOT: '1',
    STARNET_WORKSPACES: ws,
    SKYNET_WORKSPACES: ws,
    APPDATA: prof,
    LOCALAPPDATA: prof,
    XDG_DATA_HOME: prof,
    SKYNET_EDGE_TTS_PROBE: '0',
    STARNET_CLAUDE_BIN: path.join(prof, 'no-claude.cmd'),
    STARNET_REMOTE_RELAY: 'off',
    SKYNET_REMOTE_RELAY: 'off'
  });
  const r = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env, encoding: 'utf8', timeout: 15000, windowsHide: true });
  A.eq(r.status, 0, 'requiring sidecar/index.js exits 0 cleanly without open handles (status=' + r.status + ', signal=' + r.signal + ', stderr=' + String(r.stderr || '').slice(-400) + ')');
  const line = String(r.stdout || '').split(/\r?\n/).find(l => l.startsWith('BOOT_SEAM_JSON='));
  A.ok(!!line, 'boot seam probe printed structured JSON');
  const parsed = JSON.parse(line.slice('BOOT_SEAM_JSON='.length));
  A.eq(parsed.hasStart, true, 'exports startSidecar()');
  A.eq(parsed.hasDispatch, true, 'exports dispatchRoute()');
  A.eq(parsed.hasServer, true, 'exports server');
  A.eq(parsed.listening, false, 'requiring sidecar/index.js never binds a port (server.listening === false)');
  A.ok(parsed.routeCount > 250, 'exports full ROUTES table (' + parsed.routeCount + ' routes)');
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}

A.report('sidecar-boot-seam');
