// BOOT — is a Claude Code station's sign-in verdict ready when the page first asks? (2026-11-22, the 30 s cold start)
//   node dev/boot-claude-ready-probe.mjs [port]
// Boots a seeded scratch station, makes its saved brain Claude Code, restarts it, and asks /api/providers the moment it
// listens and every 250 ms after: prints how long after listen the claude-cli verdict settled, and the boot timing line.
// Uses this machine's real `claude` CLI (read-only `claude auth status`); never prints an account.
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootSeededSidecar, waitUp } from '../scripts/lib/seed.mjs';
import { sleep } from '../scripts/lib/cdp.mjs';

const PORT = Number(process.argv[2] || 8979);
const FIRST_AT = Number(process.argv[3] || 1500);   // when the window's page first asks, after listen (its scripts load first)
const base = 'http://127.0.0.1:' + PORT;
const scratch = mkdtempSync(join(tmpdir(), 'starnet-boot-probe-'));
const station = join(scratch, 'station'); mkdirSync(station, { recursive: true });
const TOKEN = 'probe' + 'a'.repeat(40);
const env = { TEMP: join(scratch, 'tmp'), TMP: join(scratch, 'tmp'), STARNET_API_TOKEN: TOKEN };
const H = { 'x-starnet-token': TOKEN }; mkdirSync(env.TEMP, { recursive: true });
const boot = (n) => bootSeededSidecar({ port: PORT, scratchDir: station, env, logFile: join(scratch, 'boot' + n + '.log') });
const stop = async (p) => { try { p.kill(); } catch {} for (let i = 0; i < 40; i++) { try { await fetch(base + '/api/health'); } catch { return; } await sleep(250); } };
let side;
try {
  side = boot(1);
  if (!(await waitUp(base + '/api/health', 120))) throw new Error('first boot never came up');
  const cur = await (await fetch(base + '/api/save', { headers: H })).json();
  const doc = cur && (cur.doc || cur);
  const agent = Object.assign({ id: 'agent', name: 'PROBE' }, doc && doc.agent, { provider: 'claude-cli' });
  const body = Object.assign({}, doc, { agent, prov: 'claude-cli' });
  const w = await fetch(base + '/api/save', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify(body) });
  console.log('save write: ' + w.status);
  await stop(side);
  side = boot(2);
  const t0 = Date.now();
  if (!(await waitUp(base + '/api/health', 240))) throw new Error('second boot never came up');
  const up = Date.now();
  await sleep(FIRST_AT);
  let settledAt = -1, first = '';
  for (let i = 0; i < 120; i++) {
    const j = await (await fetch(base + '/api/providers', { cache: 'no-store', headers: H })).json();
    const row = (j.providers || []).find(p => p.id === 'claude-cli') || {};
    const reason = String(row.reason || (row.readiness && row.readiness.reason) || JSON.stringify(row).slice(0, 120));
    if (!first) first = reason;
    if (!/checking local sign-in/.test(reason)) { settledAt = Date.now() - up; console.log('verdict: ' + reason); break; }
    await sleep(250);
  }
  console.log('first answer (' + FIRST_AT + ' ms after listen): ' + first);
  console.log('claude-cli verdict settled ' + settledAt + ' ms after the station answered (' + (up - t0) + ' ms spawn→health)');
  const log = readFileSync(join(scratch, 'boot2.log'), 'utf8').split('\n').filter(l => /boot: listening/.test(l));
  console.log(log.join('\n') || '(no boot timing line)');
} catch (e) { console.error(String((e && e.stack) || e)); process.exitCode = 1; }
finally { await stop(side); try { rmSync(scratch, { recursive: true, force: true }); } catch {} }
