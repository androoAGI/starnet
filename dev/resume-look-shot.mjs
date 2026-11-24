// RESUME — the look (2026-11-22). Shoots the RESUME screen (a re-entry whose brain is Claude Code) in the VECTOR skin,
// the way a returning Commander sees it, and prints the computed paint of every piece on it.
//   node dev/resume-look-shot.mjs [outDir] [theme]      boots its OWN seeded sidecar + headless Chrome
// theme: a phosphor swatch index (0 = amber … see #phosphor-swatches) or 'all'. Andrew's real hue is red.
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { findChrome, connectCDP, evalJS, capture, sleep } from '../scripts/lib/cdp.mjs';
import { bootSeededSidecar, waitUp } from '../scripts/lib/seed.mjs';

const out = process.argv[2] || '.worldshots/resume-look';
const themeArg = process.argv[3] || 'all';
const PORT = Number(process.env.SHOT_PORT || 8977), CDP_PORT = Number(process.env.SHOT_CDP || 9577);
mkdirSync(out, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'starnet-resume-look-'));
let chrome, cdp, side, failed = 0;
const run = (s) => evalJS(cdp, s);
const until = async (cond, ms) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await run(cond)) return true; } catch {} await sleep(400); } return false; };

// RESUME exactly as applyRecoveryMode() paints it (app.js), with the Claude Code tile open on the brain step
const ENTER_RESUME = `(() => {
  document.querySelectorAll('.screen.active').forEach(s => s.classList.remove('active'));
  const sc = document.getElementById('screen-connect'); sc.classList.add('active', 'recovery');
  const nm = 'ULTRON';
  document.getElementById('cc-title').textContent = 'RESUME ' + nm;
  document.getElementById('cc-sub').innerHTML = 'your station is intact — this only re-connects the <b>brain</b>. Identity stays as you left it.';
  document.getElementById('cc-mode').textContent = 'RESUME';
  document.getElementById('btn-wake').textContent = '⏼ RESUME STATION ▸';
  const back = document.getElementById('btn-back'); back.classList.remove('hidden'); back.textContent = '↻ RETRY AUTO-RESUME';
  const exp = document.getElementById('btn-export'); if (exp) exp.classList.remove('hidden');
  const b = document.getElementById('cc-recovery'); b.classList.remove('hidden'); b.dataset.agentName = nm;
  b.innerHTML = 'RESUMING <b>ULTRON</b> — your agent is safe. Reconnect CLAUDE CODE below to continue.';
  const p = document.querySelector('.prov[data-prov="claude-cli"]'); if (p) p.click();
  OverseerSetup.init(true, {});
  back.textContent = '↻ RETRY AUTO-RESUME';
  const st = document.getElementById('claude-cli-status'); if (st) st.textContent = '○ Claude Code is installed — sign in with your Claude account.';
  const si = document.getElementById('btn-claude-signin'); if (si) si.classList.remove('hidden');
  return { step: sc.dataset.setupStep, conn: sc.dataset.connection, blk: !document.getElementById('claude-cli-block').classList.contains('hidden') };
})()`;

const PAINT = `(() => {
  const pick = (sel) => { const n = document.querySelector(sel); if (!n) return null; const c = getComputedStyle(n), r = n.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), font: c.fontSize, color: c.color, bg: (c.backgroundColor + ' ' + c.backgroundImage).slice(0, 90), border: c.borderTopColor + ' ' + c.borderTopWidth, radius: c.borderTopLeftRadius, shadow: c.textShadow.slice(0, 40) }; };
  const o = {};
  for (const s of ['#cc-title', '#cc-recovery', '.ov-leadtag', '.ov-text-button', '#claude-cli-block .codex-signin', '#claude-cli-status', '#claude-cli-block .hint', '#btn-claude-signin', '.ov-model-selection', '#model-hint', '#btn-back', '#btn-wake', '#btn-export', '.ov-foot'])
    o[s] = pick(s);
  return o;
})()`;

try {
  // an isolated TEMP: the machine's own update snapshots would otherwise open the lineage screen (PRIOR STATION DATA FOUND)
  const tmpEnv = process.env.SHOT_REAL_TMP ? {} : { TEMP: join(scratch, 'tmp'), TMP: join(scratch, 'tmp') };
  mkdirSync(join(scratch, 'tmp'), { recursive: true }); mkdirSync(join(scratch, 'station'), { recursive: true });
  side = bootSeededSidecar({ port: PORT, scratchDir: process.env.SHOT_REAL_TMP ? scratch : join(scratch, 'station'), logFile: join(out, 'sidecar.log'), env: tmpEnv });
  if (!(await waitUp('http://127.0.0.1:' + PORT + '/api/health', 120))) throw new Error('sidecar never came up');
  chrome = spawn(findChrome(), ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--no-proxy-server',
    '--remote-debugging-port=' + CDP_PORT, '--window-size=1440,900', '--user-data-dir=' + join(scratch, 'chrome'), 'about:blank'], { stdio: 'ignore', windowsHide: true });
  cdp = await connectCDP(CDP_PORT);
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 200);' });
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' });
  const inGame = await until(`(() => { const sp = document.querySelector('#screen-splash.active'); if (sp) sp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return !!document.querySelector('#screen-game.active, #screen-connect.active'); })()`, process.env.SHOT_REAL_TMP ? 30000 : 90000);
  console.log('in game: ' + inGame + ' active: ' + await run(`Array.from(document.querySelectorAll('.screen.active')).map(s => s.id).join(',')`));
  await capture(cdp, out, 'boot-state');
  await sleep(1500);
  const swatches = await run(`Array.from(document.querySelectorAll('#phosphor-swatches .swatch')).map(s => s.dataset.theme || s.title || s.getAttribute('aria-label'))`);
  console.log('SWATCHES ' + JSON.stringify(swatches));
  const themes = themeArg === 'all' ? swatches.map((_, i) => i) : [Number(themeArg)];
  console.log('RESUME ' + JSON.stringify(await run(ENTER_RESUME)));
  await sleep(3000);
  // the tile asks this machine's real Claude Code: a shot never carries whose account answered
  await run(`(() => { const st = document.getElementById('claude-cli-status'); st.textContent = '○ Claude Code is installed — sign in with your Claude account.'; document.getElementById('btn-claude-signin').classList.remove('hidden'); return true; })()`);
  for (const i of themes) {
    await run(`document.querySelectorAll('#phosphor-swatches .swatch')[${i}].click(), true`);
    await sleep(700);
    await capture(cdp, out, 'resume-' + i + '-' + String(swatches[i] || i).replace(/[^a-z0-9]+/gi, '_').toLowerCase());
  }
  console.log(JSON.stringify(await run(PAINT), null, 1));
  // the other full screens a returning Commander can land on before the station is up (sample text in their live slots)
  const GATES = ['screen-lineage', 'screen-future', 'screen-recovery', 'screen-unreachable', 'screen-boot'];
  for (const i of themes) {
    await run(`document.querySelectorAll('#phosphor-swatches .swatch')[${i}].click(), true`);
    for (const g of GATES) {
      await run(`(() => {
        document.querySelectorAll('.screen.active').forEach(s => s.classList.remove('active'));
        const set = (id, t) => { const n = document.getElementById(id); if (n) n.textContent = t; };
        set('lineage-evidence', 'UPDATE SNAPSHOT — ~/AppData/Local/StarNet/update-snapshots · pre-0.15.4-1795384262121.starnet-backup.json');
        set('future-sub', 'saved by StarNet 0.16.0 · this build is 0.15.4');
        set('recovery-quarantine-path', '~/AppData/Roaming/ai.skynet.harness/quarantine/save-1795384262121.json');
        set('unreachable-sub', 'the station service did not answer');
        set('unreachable-code', 'LAST ANSWER — connection refused (127.0.0.1:8787) · attempt 3');
        const bl = document.querySelector('#screen-boot .boot-line, #screen-boot [id*=line]'); if (bl && !bl.textContent.trim()) bl.textContent = 'CHECKING CLAUDE CODE SIGN-IN';
        document.getElementById('${g}').classList.add('active'); return true; })()`);
      await sleep(500);
      await capture(cdp, out, g.replace('screen-', 'gate-') + '-' + i);
    }
  }
} catch (e) { console.error(String((e && e.stack) || e)); failed++; }
finally {
  try { cdp?.ws.close(); } catch {}
  try { chrome?.kill(); } catch {}
  try { side?.kill(); } catch {}
  await sleep(800);
  try { rmSync(scratch, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
}
