/* The station may only open once every part of the page is there (12-25). app.js starts the station while the scripts
   below it are still loading, and skips a module that is not there yet without a word: on a slow first opening the
   scheduled runs, the return report and the phone's chats were missing until the next reload. Here one late script is
   held back for a few seconds in a real page on a real seeded station; the modules below it must still have started. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOME_ONLY, findChrome, connectCDP, evalJS, sleep } from '../scripts/lib/cdp.mjs';
import { materializeSeedWorkspace, bootSeededSidecar, waitUp, waitDevReady } from '../scripts/lib/seed.mjs';

const failures = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); if (!ok) failures.push(name); };
const freePort = () => new Promise((resolve, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(e => e ? reject(e) : resolve(port)); });
});
const stopChild = child => new Promise(resolve => {
  if (!child || child.exitCode != null) { resolve(); return; }
  const timer = setTimeout(resolve, 6000);
  child.once('exit', () => { clearTimeout(timer); resolve(); });
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill('SIGKILL'));
  else child.kill('SIGKILL');
});

const root = mkdtempSync(join(tmpdir(), 'starnet-late-scripts-'));
const appPort = await freePort(), cdpPort = await freePort(), appUrl = `http://127.0.0.1:${appPort}/`;
materializeSeedWorkspace(join(root, 'workspace'));
const sidecar = bootSeededSidecar({ port: appPort, scratchDir: join(root, 'workspace') });
const chrome = spawn(findChrome(), ['--headless=new', ...HOME_ONLY, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--disable-gpu',
  `--remote-debugging-port=${cdpPort}`, '--window-size=1280,720', `--user-data-dir=${join(root, 'profile')}`, 'about:blank'], { stdio: 'ignore' });
let cdp = null;
try {
  check('the seeded station answers', await waitUp(appUrl));
  cdp = await connectCDP(cdpPort);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  // counted on the wire: the page's own resource list ends at 250 entries, and the page has more scripts than that
  const asked = new Set();
  await cdp.send('Network.enable');
  cdp.on('Network.requestWillBeSent', p => { try { asked.add(new URL(p.request.url).pathname); } catch {} });
  let held = 0;
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*app/autosessions.js*' }] });
  cdp.on('Fetch.requestPaused', async p => { held++; await sleep(+process.env.STARNET_TEST_HOLD_MS || 8000); cdp.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); });
  await cdp.send('Page.navigate', { url: appUrl });
  check('the station opens', await waitDevReady(cdp, evalJS, { url: appUrl }));
  check('one late script was really held back', held === 1, String(held));
  const read = () => ({ remote: asked.has('/api/remote/recent'), briefing: asked.has('/api/away/briefing/deliver'), asked: asked.size });
  let seen = read();
  for (const end = Date.now() + 25000; Date.now() < end && !(seen.remote && seen.briefing); seen = read()) await sleep(400);
  check('the phone\'s chats are picked up although their script came late', seen.remote, JSON.stringify(seen));
  check('the return report is asked for although its script came late', seen.briefing, JSON.stringify(seen));
} catch (error) {
  console.log('FAIL harness :: ' + (error && error.stack || error)); failures.push('harness');
} finally {
  try { if (cdp) await Promise.race([cdp.send('Browser.close'), sleep(2000)]); } catch {}
  try { cdp?.ws.close(); } catch {}
  await Promise.all([stopChild(chrome), stopChild(sidecar)]);
  for (let attempt = 0; attempt < 50; attempt++) {
    try { rmSync(root, { recursive: true, force: true }); break; }
    catch (error) { if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code) || attempt === 49) throw error; await sleep(200); }
  }
}
console.log('\n=== ' + (failures.length ? 'FAILURES: ' + failures.join(', ') : 'ALL CHECKS PASSED') + ' ===');
process.exit(failures.length ? 1 : 0);
