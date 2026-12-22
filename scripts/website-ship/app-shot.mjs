// the real desktop UI with the homepage ship loaded and a scripted reply from a local stand-in provider (no model, no network)
import http from 'node:http'; import { readFileSync, writeFileSync } from 'node:fs'; import { join } from 'node:path';
const MODEL = 'anthropic/claude-sonnet-4.6', REPLY = `The March notes are ready. I read the 41 commits since v2.0 and split the work with **QUILL** and **TESS**.

### What changed
- Import works with files over 2 GB
- Search answers in one window instead of three
- Two login bugs are gone

### Needs you
1. Pick the headline: *"Bigger files, faster search"* or *"Search, rebuilt"*
2. Confirm the date, **March 14**

The draft is in \`release-notes.md\`. TESS found one claim with no source, so I left it out.`;
const mock = http.createServer((q, r) => { if (q.url.includes('/models')) { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end(JSON.stringify({ data: [{ id: MODEL, name: 'Claude Sonnet 4.6', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015' }, supported_parameters: ['tools'] }] })); }
  if (q.url.includes('/chat/completions')) { let b = ''; q.on('data', d => b += d); q.on('end', () => { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.write('data: ' + JSON.stringify({ choices: [{ delta: { content: REPLY } }] }) + '\n\n'); r.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5200, completion_tokens: 180, total_tokens: 5380 } }) + '\n\n'); r.write('data: [DONE]\n\n'); r.end(); }); return; } r.writeHead(404); r.end('{}'); });
await new Promise(r => mock.listen(0, '127.0.0.1', r)); process.env.SKYNET_OPENROUTER_BASE = `http://127.0.0.1:${mock.address().port}/api/v1`; process.env.SKYNET_DEFAULT_MODEL = MODEL;
const { boot, HERE, OUT, artReady } = await import('./lab.mjs'), { sleep } = await import('../lib/cdp.mjs');
const station = JSON.parse(readFileSync(join(HERE, 'station.json'), 'utf8')); for (const p of station.props) if (p.t === 'bay') p.onboard = true;
const S = await boot({ station, w: 1600, h: 1000, preload: readFileSync(join(HERE, 'clock.js'), 'utf8') });
const snap = async n => { const r = await S.cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, n), Buffer.from(r.data, 'base64')); };
try { await artReady(S.ev); await S.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1.5, mobile: false }); await S.ev('StationUI.setLook({ roomLighting: 55 }) && true');
  await S.ev(readFileSync(join(HERE, 'script.js'), 'utf8') + ';GhostLine.draw = () => {}; window.__at = (ms, f) => setTimeout(f, ms); __work(); 1'); await sleep(1500);
  await S.ev(`(() => { const t = document.getElementById('chat-input'); t.focus(); t.value = 'Write the release notes for the March update. Show me what still needs me.'; t.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('chat-send').click(); })()`);
  await sleep(4000); console.log(await S.ev(`(() => { try { World.setCinecamIdle && World.setCinecamIdle(1e9); const r = App.station().rooms().find(q => q.name === 'CREW DECK'); return JSON.stringify([typeof World.setFocusRoom, World.setFocusRoom(r.id, { pan: true }), r.id]); } catch (e) { return String(e); } })()`)); await sleep(+process.argv[2] || 5000); await S.ev("(() => { const l = document.getElementById('chat-log') || document.querySelector('#chat-panel [data-scroll], .chat-log'); if (l) l.scrollTop = 0; })()"); await sleep(700); await snap('app.png');
} catch (e) { console.error(e); } finally { await S.stop(); mock.close(); process.exit(0); }
