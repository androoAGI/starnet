// ONBOARDING FOCUS live proof (support 11-21, "existing station blocked by onboarding"): real Chrome over CDP, a real
// seeded sidecar, a deterministic local mock model. A station with a crew whose lead (Overseer) is not marked onboarded
// opens into GET ACQUAINTED. The Commander clicks a crew member's session while the questions are up (the report:
// "selecting existing Zeus sessions"), finishes the questions, and reloads. Recorded: which agent the answers and the
// onboarded mark landed on, the lead's saved flag on the station, and whether the reload opens GET ACQUAINTED again.
// Owns only its child processes and a fresh scratch workspace. No paid service is called.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { launchChrome, connectCDP, evalJS, collectDiagnostics, sleep } from '../scripts/lib/cdp.mjs';
import { waitUp, waitDevReady } from '../scripts/lib/seed.mjs';

const port = Number(process.env.OFP_PORT || 9191), cdpPort = Number(process.env.OFP_CDP || 9591);
const url = `http://127.0.0.1:${port}/`, out = join(tmpdir(), 'starnet-onboarding-focus-proof');
const ws = join(out, 'ws'), profile = join(out, 'profile');
rmSync(out, { recursive: true, force: true }); mkdirSync(profile, { recursive: true });
let seed, chrome, cdp, log = '';
const model = 'ofp-proof/model';
const reply = parsed => {
  const msgs = parsed.messages || [];
  const all = msgs.map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')).join('\n');
  if (all.includes('THE READ')) return 'READ: you want a weekly newsletter running.\nPURPOSE: Run a weekly newsletter about indie games\nSTACK: NONE';
  if (all.includes('THE TUESDAY')) return 'ACK: a newsletter, good.\nASK: NONE';
  return 'Ready.';
};
const mock = createServer((req, res) => {
  if (req.url.includes('/models')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [{ id: model, context_length: 32000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); return; }
  let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
    let parsed = {}; try { parsed = JSON.parse(raw); } catch {}
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: reply(parsed) } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 8, completion_tokens: 8 } }) + '\n\n'); res.end('data: [DONE]\n\n');
  });
});
await new Promise(r => mock.listen(0, '127.0.0.1', r));
const env = { ...process.env, SKYNET_PORT: String(port), SKYNET_DEFAULT_MODEL: model, APPDATA: profile, LOCALAPPDATA: profile, XDG_DATA_HOME: profile,
  SKYNET_OPENROUTER_KEY: 'ofp-proof-local-key', SKYNET_OPENROUTER_BASE: `http://127.0.0.1:${mock.address().port}/api/v1`,
  SKYNET_REFLECTION: '0', SKYNET_NIGHTSHIFT: '0', SKYNET_CRON_ENABLED: '0' };
seed = spawn(process.execPath, ['dev/seed.js', '--keep', '--workspace', ws], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
seed.stdout.on('data', b => log += b); seed.stderr.on('data', b => log += b);
const ev = s => evalJS(cdp, s);
const until = async (expr, msg, tries = 120) => { for (let i = 0; i < tries; i++) { if (await ev(expr)) return; await sleep(250); } throw Error(msg); };
const savedLead = async () => JSON.parse(await ev(`(async () => { const r = await (await fetch('/api/save?agent=agent', { cache: 'no-store' })).json();
  const s = r.save || {}; const a = s.agent || {}; const crew = (s.agents || []).filter(x => x.id !== 'agent').map(x => ({ id: x.id, name: x.name, onboarded: x.onboarded, purpose: x.purpose || '' }));
  return JSON.stringify({ onboarded: a.onboarded, purpose: a.purpose || '', crew }); })()`));
const receipt = {};
try {
  if (!(await waitUp(url))) throw Error('seeded sidecar did not start: ' + log.slice(-1500));
  chrome = launchChrome({ cdpPort, profileDir: join(out, 'chrome') });
  cdp = await connectCDP(cdpPort); const diag = collectDiagnostics(cdp);
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable'); await cdp.send('Page.navigate', { url });
  if (!(await waitDevReady(cdp, evalJS, { url }))) throw Error('dev station did not enter game');

  // 1. an established station: a crew member with its own purpose and session
  const zeus = JSON.parse(await ev(`JSON.stringify((() => { const a = App.summonAgent({ name: 'ZEUS', agentName: 'ZEUS', role: 'specialist' }, { activate: false, desk: false });
    return { id: a && a.id }; })())`));
  if (!zeus.id) throw Error('could not summon a crew member');
  const zeusWs = await ev(`(() => { const w = Workstreams.create('ZEUS work', { agentId: ${JSON.stringify(zeus.id)}, activate: false }); App.persist(); return w && w.id; })()`);
  receipt.crew = { id: zeus.id, session: zeusWs };
  // 2. the lead is not marked onboarded (the report's state: the CLI and the app both say setup is unfinished)
  await ev(`(() => { const h = App.currentAgent(); h.onboarded = false; h.purpose = ''; App.persist(); })()`);
  await until(`(async () => { const r = await (await fetch('/api/save?agent=agent', { cache: 'no-store' })).json(); return r.save && r.save.agent && r.save.agent.onboarded === false; })()`, 'the not-onboarded lead never reached the station file');
  receipt.before = await savedLead();
  await cdp.send('Page.reload');
  await until(`typeof Onboarding !== 'undefined' && Onboarding.isRunning && Onboarding.isRunning()`, 'GET ACQUAINTED did not open for a not-onboarded lead', 240);
  receipt.awakeningOnBoot = true;

  // 3. answer, and click the crew member's session partway through (as the report did)
  let switched = false, steps = 0; const trail = []; receipt.trail = trail;
  for (let i = 0; i < 1200; i++) {
    if (!(await ev(`Onboarding.isRunning()`))) break;
    const s = JSON.parse(await ev(`JSON.stringify((() => { const p = document.querySelector('.fnv-dialogue.show'); if (!p) return { closed: true };
      return { line: (p.querySelector('.fnv-line') || {}).textContent || '', more: !!p.querySelector('.fnv-more.show'),
        opts: [...p.querySelectorAll('.fnv-opts .fnv-opt')].map(b => b.textContent.trim()), ta: !!p.querySelector('.fnv-custom-in') }; })())`));
    if (s.closed) { await sleep(250); continue; }
    const sig = s.line.slice(0, 90) + ' || ' + s.opts.join(' / ').slice(0, 160) + (s.ta ? ' [text]' : '') + (s.more ? ' [more]' : '');
    if ((s.opts.length || s.ta || s.more) && (!trail.length || trail[trail.length - 1] !== sig)) { trail.push(sig); if (trail.length > 80) throw Error('the driver is looping'); }
    if (steps >= 2 && !switched && process.env.OFP_NO_SWITCH !== "1") {
      // the rail click on a crew session: the app's own door for it (openWorkstream focuses that session's agent)
      const sw = zeusWs ? await ev(`(() => { App.openWorkstream(${JSON.stringify(zeusWs)}); return App.currentAgent().id; })()`)
        : await ev(`(() => { const row = [...document.querySelectorAll('[data-ws-id]')].find(r => /ZEUS/.test(r.textContent)); if (row) row.click(); return App.currentAgent().id; })()`);
      receipt.focusedAfterClick = sw; switched = true;
    }
    if (s.ta) { const ok = await ev(`(() => { const t = document.querySelector('.fnv-dialogue.show .fnv-custom-in'), b = document.querySelector('.fnv-dialogue.show .fnv-custom-send'); if (!t || !b) return false; t.value = 'I want to run a weekly newsletter about indie games.'; t.dispatchEvent(new Event('input', { bubbles: true })); b.click(); return true; })()`); if (ok) steps++; }
    else if (s.opts.length) { const pick = s.opts.findIndex(o => /quick|short|recommended|one room/i.test(o)); await ev(`[...document.querySelectorAll('.fnv-dialogue.show .fnv-opts .fnv-opt')][${pick >= 0 ? pick : 0}].click()`); steps++; }
    else if (s.more) await ev(`document.querySelector('.fnv-dialogue.show .fnv-more').click()`);
    await sleep(200);
  }
  if (await ev(`Onboarding.isRunning()`)) throw Error('the questions never finished (steps ' + steps + ')');
  receipt.switchedMidway = switched; receipt.answered = steps;
  receipt.live = JSON.parse(await ev(`JSON.stringify((() => { const all = App.agents(); const h = all.find(a => a.id === 'agent') || {}, z = all.find(a => a.id === ${JSON.stringify(zeus.id)}) || {};
    return { focused: App.currentAgent().id, lead: { onboarded: h.onboarded, purpose: h.purpose || '' }, crew: { onboarded: z.onboarded, purpose: z.purpose || '' } }; })())`));
  await sleep(2500);   // the write-through to the station file is debounced
  receipt.after = await savedLead();

  // 4. reload: does GET ACQUAINTED come back?
  await cdp.send('Page.reload');
  if (!(await waitDevReady(cdp, evalJS, { url }))) { /* the awakening holds the floor dark: waitDevReady may not settle */ }
  await sleep(3000);
  receipt.awakeningAfterReload = await ev(`typeof Onboarding !== 'undefined' && Onboarding.isRunning && Onboarding.isRunning()`);
  receipt.exceptions = diag.exceptions;
  writeFileSync(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt, null, 2));
} catch (e) {
  console.error('PROOF ERROR', e && e.stack || e); console.log(JSON.stringify(receipt, null, 2)); process.exitCode = 1;
} finally {
  try { cdp && cdp.close && cdp.close(); } catch {}
  try { chrome && chrome.kill && chrome.kill(); } catch {}
  if (seed && seed.exitCode == null) { if (process.platform === 'win32') spawn('taskkill', ['/PID', String(seed.pid), '/T', '/F'], { stdio: 'ignore' }); else seed.kill('SIGTERM'); }
  mock.close();
  setTimeout(() => process.exit(process.exitCode || 0), 1500);
}
