/* scripts/qa/journeys-habits.mjs — H1 to H8: the habits of someone who uses StarNet every day.
 *
 * WHY: every other check opens a screen and looks at it. People also leave a screen and come back, close StarNet and reopen
 * it, rename things, edit something that already has results, hold Enter, and meet a model that fails. The 0.17.0 review
 * found 51 problems that way with every other check green. These eight journeys do those things.
 *
 * HOW THEY WORK
 *   - They run from scripts/qa/journeys.mjs (`npm run qa:journeys`, `--only H` for these alone, `--only H3` for one). Each
 *     boots its own station, in its own temp folders with a scripted model, and its own browser, one at a time, on the
 *     ports the runner was given, and closes both when it ends, also when it fails.
 *   - Everything is done the way a person does it: real mouse and key events, on something that is visible and has nothing
 *     on top of it. App state is read only to confirm what was saved.
 *   - A step that cannot be done throws CannotDo. The check it was for is then BLOCKED: the run ends nonzero, and nothing
 *     is ever passed because it could not be tried.
 *   - Every "it is gone" is paired with an "it is there", so an empty screen never passes.
 *   - The name of a check says what the person would lose. The words that vary go in the detail, because the name is what the
 *     Guardian files a finding under. ref is the number of the problem in the 0.17.0 review the check came from.
 *
 * STARNET_QA_CODE_DIR=<folder> runs the station from another checkout (scripts/lib/seed.mjs), e.g. a release candidate.
 */
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, launchChrome, CDP, evalJS, capture } from '../lib/cdp.mjs';
import { CODE_DIR, materializeSeedWorkspace, bootSeededSidecar, isUp } from '../lib/seed.mjs';
import { createScratch } from '../lib/scratch.mjs';
import { isolatedOsDataEnv } from './beginner-run.mjs';

const J = (v) => JSON.stringify(v);
/** What the scripted model answers unless a journey tells it otherwise. It must not sound like a claim to have saved or done something. */
const ANSWER = 'Here it is, short and clear.';
const MODEL = 'test/alpha';

/** A step a person could not do. The check it was for is BLOCKED, never passed. */
export class CannotDo extends Error {}

/* ═══════════════════════════ the scripted model ═══════════════════════════
 * Speaks the OpenRouter wire on a free local port. It answers at once with a plain sentence, unless the journey set a rule
 * with script(): what it returns for a request (words to say, tools to call, one of the FAULTS) is the answer. Every request
 * is kept in `asked`, so a check can read what an agent was really told and given. */
/** The ways a model service goes wrong, as it says them. */
const FAULTS = {
  error: { status: 400, body: { error: { code: 400, message: 'Provider returned error' } } },
  busy: { status: 500, body: { error: { code: 500, message: 'Internal error' } } },   // the station tries this one again by itself
  credits: { status: 402, body: { error: { code: 402, message: 'Insufficient credits. Add more using https://openrouter.ai/credits' } } },
  long: { status: 400, body: { error: { code: 400, message: "This endpoint's maximum context length is 200000 tokens. However, you requested about 240000 tokens." } } },
  cut: { say: 'This answer starts well, but the connection drops halfway thr', cut: true },
  broken: { broken: true }   // a malformed reply: the provider ends it as an error of its own
};
/** A moment the journey decides: { when, now() }. A scripted answer can wait for it. */
const moment = () => { let now; const when = new Promise(r => { now = r; }); return { when, now }; };
const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => (p && p.text) || '').join('\n') : '';
const USAGE = { prompt_tokens: 1200, completion_tokens: 60, total_tokens: 1260, cost: 0.0015 };

export function startScriptedModel() {
  const asked = [];
  let rule = null;
  const server = createServer((req, res) => {
    const json = (code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    const url = req.url || '';
    if (url.includes('/models')) {
      return json(200, { data: ['test/alpha', 'test/beta'].map(id => ({ id, name: id, context_length: 200000, pricing: { prompt: '0.000001', completion: '0.000004' }, supported_parameters: ['tools', 'reasoning'] })) });
    }
    if (/\/(key|credits|auth)/.test(url)) return json(200, { data: { label: 'scripted', usage: 1, limit: null, total_credits: 10, total_usage: 1 } });
    if (!url.includes('/chat/completions')) return json(404, {});
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      let body = {}; try { body = JSON.parse(raw); } catch (_) {}
      const messages = Array.isArray(body.messages) ? body.messages : [];
      let at = -1; messages.forEach((m, i) => { if (m && m.role === 'user') at = i; });
      const ask = {
        at: Date.now(), model: body.model, stream: !!body.stream, messages, tools: (body.tools || []).map(t => t.function && t.function.name),
        system: messages.filter(m => m && m.role === 'system').map(m => textOf(m.content)).join('\n'),
        last: at >= 0 ? textOf(messages[at].content) : '', all: messages.map(m => textOf(m && m.content)).join('\n'),
        results: messages.slice(at + 1).filter(m => m && m.role === 'tool').map(m => textOf(m.content))
      };
      asked.push(ask);
      answer(ask, (rule && rule(ask)) || { say: ANSWER });
    });

    function answer(ask, plan) {
      if (plan.status) return json(plan.status, plan.body, plan.headers);
      const finish = plan.broken ? 'error' : plan.calls ? 'tool_calls' : 'stop', why = plan.broken ? { native_finish_reason: 'MALFORMED_FUNCTION_CALL' } : {};
      const calls = (plan.calls || []).map((c, i) => ({ index: i, id: 'call_' + ask.at + '_' + i, type: 'function', function: { name: c.name, arguments: typeof c.args === 'string' ? c.args : JSON.stringify(c.args || {}) } }));
      const go = () => {
        if (res.destroyed) return;
        if (!ask.stream) return json(200, { id: 'scripted', model: ask.model, choices: [{ index: 0, message: { role: 'assistant', content: plan.say || (calls.length ? null : '{}'), ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: finish, ...why }], usage: USAGE });
        if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const send = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
        const words = String(plan.say || ''), step = plan.step || 40;
        let i = 0;
        const end = () => {
          if (plan.cut) return res.destroy();
          if (calls.length) send({ choices: [{ delta: { tool_calls: calls } }] });
          send({ choices: [{ delta: {}, finish_reason: finish, ...why }], usage: USAGE });
          res.write('data: [DONE]\n\n'); res.end();
        };
        const next = () => {
          if (res.destroyed) return;
          if (i >= words.length) return end();
          send({ choices: [{ delta: { content: words.slice(i, i + step) } }] }); i += step;
          setTimeout(next, plan.gap || 5);
        };
        next();
      };
      // the headers of a slow answer go at once: only its words are late. until: a promise the journey settles when it is done looking
      if ((plan.wait || plan.until) && ask.stream) { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' }); res.write(': waiting\n\n'); }
      if (plan.until) plan.until.then(go); else if (plan.wait) setTimeout(go, plan.wait); else go();
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    asked, base: 'http://127.0.0.1:' + server.address().port + '/api/v1',
    script(fn) { rule = fn; },
    close() { server.closeAllConnections?.(); server.close(); }
  })));
}

/** Telegram's servers, as far as one person's private chat with one bot goes. type(): the person sends a message. told: what they were sent. */
export function startPhone() {
  const typed = [], told = [];
  let number = 100;
  const server = createServer(async (req, res) => {
    let raw = ''; try { for await (const part of req) raw += part; } catch (_) { return; }
    let body = {}; try { body = JSON.parse(raw); } catch (_) {}
    const wanted = (req.url || '').split('/').pop(), since = Number(body.offset) || 0;
    let result = true;
    if (wanted === 'getMe') result = { id: 333, is_bot: true, first_name: 'Station', username: 'StationBot' };
    if (wanted === 'sendMessage') { told.push(String(body.text || '').replace(/<[^>]+>/g, '')); result = { message_id: ++number }; }
    if (wanted === 'getUpdates') {
      const news = () => since < 0 ? [] : typed.filter(u => u.update_id >= since);
      for (let i = 0; i < 20 && since >= 0 && !news().length; i++) await sleep(50);
      result = news();
    }
    if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, result })); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    told, base: 'http://127.0.0.1:' + server.address().port,
    type(words) { const id = ++number; typed.push({ update_id: id, message: { message_id: id, date: Math.floor(Date.now() / 1000), chat: { id: 900, type: 'private' }, from: { id: 77, username: 'me' }, text: words } }); },
    close() { server.closeAllConnections?.(); server.close(); }
  })));
}

/* ═══════════════════════════ the station and its screen ═══════════════════════════ */

/* Runs in the page before a press. find: the thing it is aimed at. A press that would land on something else never reaches it.
   window.__press then says how it went: done, missed (something else lay under the pointer) or lost (the thing was gone before the
   button came up, so there was no click). */
const GUARD = String(function (find) {
  if (!window.__guard) {
    const g = window.__guard = { find: null, thing: null, down: null };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) addEventListener(type, (ev) => {
      if (type === 'pointerdown') {
        g.down = ev.target; g.thing = g.find && g.find();
        window.__press = !g.find ? '' : g.thing && (g.thing.contains(g.down) || g.down.contains(g.thing)) ? 'lost' : 'missed';
        g.find = null;
      } else if (type === 'click' && window.__press === 'lost' && (ev.target === g.down || g.thing.contains(ev.target))) window.__press = 'done';
      if (window.__press === 'missed') { ev.stopImmediatePropagation(); ev.preventDefault(); }
    }, true);
  }
  window.__guard.find = find;
});

// Nothing of the person who runs this reaches a station here: not their profile folders, not their keys, not their settings.
export function strangerEnv(home) {
  const env = isolatedOsDataEnv(home);
  env.XDG_CONFIG_HOME = join(home, 'xdg-config');
  for (const dir of Object.values(env)) mkdirSync(dir, { recursive: true });
  for (const key of Object.keys(process.env)) {
    if (/^(SKYNET|STARNET)_/i.test(key) || /(API_?KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS?)$/i.test(key)
      || /^(OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE|XAI|GROQ|CLAUDE|CODEX|MISTRAL|DEEPSEEK|TOGETHER|FIREWORKS|OLLAMA|TELEGRAM|DISCORD|SLACK)/i.test(key)) env[key] = undefined;
  }
  return env;
}

const KEYS = {
  Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8], Delete: ['Delete', 46], ' ': ['Space', 32, ' '],
  ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], Home: ['Home', 36], End: ['End', 35], F10: ['F10', 121]
};

export class Station {
  constructor({ id, A, port, cdpPort, outDir, win, scratch }) {
    Object.assign(this, { id, A, port: Number(port), cdpPort, outDir, win, scratch });
    this.url = `http://127.0.0.1:${port}/`;
    this.folders();
    this.model = null; this.phone = null; this.sidecar = null; this.browser = null; this.cdp = null;
    // whatever ends this process early (a timeout, Ctrl+C, a bug), the station and the browser end with it
    process.once('exit', () => { for (const child of [this.sidecar, this.browser]) { try { child && child.kill('SIGKILL'); } catch (_) {} } });
    this.did = [];              // the last things the person did, for the detail of a red check
    this.pageErrors = [];
    this.shots = 0;
    this.born = Date.now();
  }

  // one folder holds everything of a station: it also writes beside its workspace, not only in it
  folders() {
    const root = this.scratch.dir('station');
    for (const kind of ['workspace', 'home', 'files', 'browser']) mkdirSync(this[kind === 'browser' ? 'profile' : kind] = join(root, kind));
  }

  /* ---- power ---- */

  /** Boot the station. seed(workspace) writes its save first; without one it is a brand-new station. */
  async boot({ seed, dev = true, fullAccess = false, env = {} } = {}) {
    if (!this.model) this.model = await startScriptedModel();
    if (seed) seed(this.workspace);
    this.how = { dev, fullAccess, env };
    await this.power();
  }
  async power() {
    if (await isUp(this.url)) throw new CannotDo('something else already answers on :' + this.port);
    const { dev, fullAccess, env } = this.how;
    this.log = join(this.outDir, `_${this.id}-station.log`);
    this.sidecar = bootSeededSidecar({
      port: this.port, model: MODEL, key: 'scripted-model-key', scratchDir: this.workspace, dev, fullAccess, logFile: this.log,
      env: { ...strangerEnv(this.home), SKYNET_OPENROUTER_BASE: this.model.base, SKYNET_EDGE_TTS_PROBE: '0', SKYNET_LIVE_PRICES: '0',
        STARNET_CLAUDE_BIN: join(this.home, 'no-claude-here.cmd'), STARNET_AGY_BIN: join(this.home, 'no-agy-here.cmd'), STARNET_DESK_CODE_TO_LOG: '1', ...env }
    });
    for (const t0 = Date.now(); Date.now() - t0 < 45000; await sleep(150)) {
      if (this.sidecar.exitCode !== null) break;
      if (await isUp(this.url + 'api/health')) return;
    }
    throw new CannotDo('the station did not come up: ' + this.console().slice(-300));
  }
  console() { try { return readFileSync(this.log, 'utf8'); } catch (_) { return ''; } }
  /** The six digits the station printed for the confirmation this message asks for, as the person at its console reads them. */
  deskCode(message) {
    const label = (String(message).match(/\(confirmation ([A-Z0-9]{1,6})\)/) || [])[1];
    const said = [...this.console().matchAll(/Type code (\d{6}) in the StarNet page that asks for confirmation ([A-Z0-9]{1,6})\./g)].filter(m => m[2] === label).pop();
    return said ? said[1] : null;
  }
  /** The station stops the way it does when StarNet is closed on Windows, or when the machine loses it. */
  async powerOff() {
    const child = this.sidecar; this.sidecar = null;
    if (!child || child.exitCode !== null || child.signalCode) return;
    const gone = new Promise(resolve => child.once('exit', resolve));
    try { child.kill('SIGKILL'); } catch (_) {}
    await Promise.race([gone, sleep(4000)]);
  }

  /** Open StarNet in this person's browser. The same browser profile is kept for the whole journey, as at home. */
  async open({ ready } = {}) {
    if (!this.browser) {
      if (await isUp(`http://127.0.0.1:${this.cdpPort}/json/version`)) throw new CannotDo('another browser already answers on :' + this.cdpPort);
      this.browser = launchChrome({ cdpPort: this.cdpPort, win: this.win, profileDir: this.profile, scrollbars: true, args: ['--no-proxy-server'] }).proc;
      this.browser.on('error', () => {});
    }
    const base = `http://127.0.0.1:${this.cdpPort}`;
    let tab = null;
    for (const t0 = Date.now(); !tab && Date.now() - t0 < 20000; await sleep(150)) {
      tab = await fetch(base + '/json/new?about:blank', { method: 'PUT' }).then(r => r.json()).catch(() => null);
    }
    if (!tab) throw new CannotDo('the browser did not start');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    // the page a new browser opens by itself is closed, so there is one page as in the app
    for (const other of await fetch(base + '/json/list').then(r => r.json()).catch(() => [])) {
      if (other.type === 'page' && other.id !== tab.id) await fetch(base + '/json/close/' + other.id).catch(() => {});
    }
    this.cdp = new CDP(ws);
    this.dialogs = [];
    this.cdp.on('Runtime.exceptionThrown', p => this.pageErrors.push(String((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text || '').slice(0, 200)));
    this.cdp.on('Page.fileChooserOpened', p => { const pick = this.picking; this.picking = null; if (pick) this.cdp.send('DOM.setFileInputFiles', { files: pick.files, backendNodeId: p.backendNodeId }).then(pick.done, pick.fail); });
    this.cdp.on('Page.javascriptDialogOpening', p => {
      this.dialogs.push(p.message);
      const text = p.type === 'prompt' && this.typesIntoPrompt ? this.typesIntoPrompt(p.message) : '';
      this.cdp.send('Page.handleJavaScriptDialog', { accept: this.sayYes !== false && text !== null, promptText: text || '' }).catch(() => {});
    });
    for (const domain of ['Page', 'Runtime', 'DOM']) await this.cdp.send(domain + '.enable');
    await this.cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
    await this.cdp.send('Page.navigate', { url: this.url });
    const up = ready || `document.getElementById('screen-game')?.classList.contains('active') && document.getElementById('chat-input')?.getClientRects().length`;
    if (!(await this.until(up, 45000))) throw new CannotDo('StarNet never finished opening');
    await sleep(300);
    this.note('StarNet is open');
  }
  /** Close StarNet: its window first, which sends its last save, then the station. */
  async close() {
    const tab = this.cdp; this.cdp = null;
    if (tab) { tab.send('Page.close').catch(() => {}); await sleep(900); try { tab.ws.close(); } catch (_) {} }
    await this.powerOff();
  }
  async reopen(options) { this.note('closed StarNet and opened it again'); await this.close(); await this.power(); await this.open(options); }
  /** Go on with a brand-new station, in a browser that has never opened StarNet. */
  async anew(options) { this.note('a brand-new station'); await this.shut(); this.folders(); await this.boot(options); }
  async shut() {
    try { this.cdp && this.cdp.ws.close(); } catch (_) {}
    this.cdp = null;
    await this.powerOff();
    const browser = this.browser; this.browser = null;
    if (browser && browser.exitCode === null) {
      const gone = new Promise(resolve => browser.once('exit', resolve));
      try { browser.kill('SIGKILL'); } catch (_) {}
      await Promise.race([gone, sleep(4000)]);
    }
    for (const stand of ['model', 'phone']) if (this[stand]) { this[stand].close(); this[stand] = null; }
  }

  /* ---- eyes ---- */

  js(expression) { if (!this.cdp) throw new CannotDo('StarNet is not open'); return evalJS(this.cdp, expression); }
  /** Wait for something to become true on the page. Returns its value, or null when the time is up. */
  async until(expression, ms = 8000, every = 100) {
    for (const t0 = Date.now(); ; await sleep(every)) {
      const v = await this.js(expression).catch(() => null);
      if (v) return v;
      if (Date.now() - t0 >= ms) return null;
    }
  }
  /** The same, for something outside the page (the scripted model's requests, a file). */
  async untilThat(fn, ms = 8000) {
    for (const t0 = Date.now(); ; await sleep(80)) { const v = await fn(); if (v) return v; if (Date.now() - t0 >= ms) return null; }
  }
  /** What a person can read in a part of the screen ('' when it is not on the screen). */
  async read(sel) {
    let text = '';   // something that is just fading in is still see-through: look again before saying that nothing is there
    for (let i = 0; i < 6 && !(text = await this.js(`[...document.querySelectorAll(${J(sel)})].filter(e => e.checkVisibility && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length && !e.closest('.term-closing')).map(e => e.innerText).join('\\n').replace(/[ \\t]+/g, ' ').trim()`)); i++) await sleep(100);
    return text;
  }

  /** Where to press for this element: visible, on top, standing still. { x, y } or what is wrong with it. */
  async spot(sel, words, { exact = false, last = false, left = false, press = false } = {}) {
    return this.js(`(async () => {
      const words = ${J(words == null ? null : String(words).toLowerCase())}, seen = e => !e.closest('.term-closing') && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1;   // a window that is fading out is already gone
      const label = e => (e.innerText || e.value || e.getAttribute('aria-label') || e.title || '').trim().replace(/\\s+/g, ' ').toLowerCase();
      const find = () => {
        const all = [...document.querySelectorAll(${J(sel)})].filter(seen).filter(e => words === null || (${exact} ? label(e) === words : label(e).includes(words) || (e.getAttribute('aria-label') || '').toLowerCase().includes(words)));
        if (words !== null && !${exact}) all.sort((a, b) => label(a).length - label(b).length);
        return ${last} ? all[all.length - 1] : all[0];
      };
      const e = find();
      if (!e) return null;
      const box = () => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
      const inView = () => { const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, h = document.elementFromPoint(x, y); return h && (e === h || e.contains(h)); };
      if (!inView()) e.scrollIntoView({ block: 'nearest' });
      const frames = () => new Promise(r => { const t = setTimeout(r, 250); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(); })); });
      const was = box(); await frames(); const [x0, y0, w, h] = box();
      const x = x0 + (${left} ? Math.min(40, w / 2) : w / 2), y = y0 + h / 2, top = document.elementFromPoint(x, y);
      const still = was.every((v, i) => Math.abs(v - [x0, y0, w, h][i]) < 1), on = !!top && (top === e || e.contains(top) || (top.contains(e) && !top.matches('body,html'))), off = e.disabled === true || e.getAttribute('aria-disabled') === 'true';
      if (${press} && on && still && !off) (${GUARD})(find);
      return { x, y, still, on, off,
        cover: top ? (top.closest('[id]') ? '#' + top.closest('[id]').id : top.tagName.toLowerCase() + '.' + String(top.className).split(' ')[0]) : 'nothing', coach: !!(top && top.closest('#nav-coach')) };
    })()`);
  }
  /** Is this on the screen, uncovered, right now? */
  async sees(sel, words, options) { const s = await this.spot(sel, words, options).catch(() => null); return !!(s && s.on); }

  /* ---- hands ---- */

  // SKYNET_JOURNEY_TRACE=1 prints each thing the person does, with the seconds since the journey began
  note(what) { this.did.push(what); if (this.did.length > 40) this.did.shift(); if (process.env.SKYNET_JOURNEY_TRACE) console.log(`      ${((Date.now() - this.born) / 1000).toFixed(1)} ${what}`); }
  async mouse(x, y) {
    const at = { x, y, button: 'left', clickCount: 1 };
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
    await sleep(40);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
  }
  async click(sel, words, { ms = 8000, ...options } = {}) {
    let s = null, presses = 0;
    for (const t0 = Date.now(); ; await sleep(80)) {
      s = await this.spot(sel, words, { ...options, press: true });
      if (s && s.on && s.still && !s.off) {
        await this.mouse(s.x, s.y); presses++;
        // the page may move or redraw in the moment between looking, pressing and letting go: then press again, as a person does.
        // Some buttons act as soon as they are pressed and are gone before the click: only one that is there again was lost.
        const went = await this.js('window.__press').catch(() => 'done');
        if (went !== 'missed' && !(went === 'lost' && await this.untilThat(() => this.sees(sel, words, options), 600))) break;
      }
      // the one-time hint over the dock is dismissed the way a person does it, with its own button
      if (s && s.coach) { const x = await this.spot('#nav-coach-x'); if (x && x.on) await this.mouse(x.x, x.y); }
      if (Date.now() - t0 >= ms) {
        const what = (words ? `"${words}"` : sel);
        throw new CannotDo(!s ? `${what} is not on the screen` : s.off ? `${what} is greyed out` : !s.on ? `${what} is covered by ${s.cover}` : `${what} never stands still`);
      }
    }
    this.note('pressed ' + (words || sel) + (presses > 1 ? ` (${presses} times: it moved or was redrawn under the pointer)` : ''));
  }
  /** Rest the pointer on something without pressing. */
  async hover(sel, words, options) {
    const s = await this.untilThat(async () => { const at = await this.spot(sel, words, options); return at && at.on && at.still && at; }, 3000) || await this.spot(sel, words, options);   // a list that is sliding open is waited for
    if (!s || !s.on) throw new CannotDo((words || sel) + ' cannot be pointed at: it is ' + (s ? 'covered by ' + s.cover : 'not on the screen'));
    for (const x of [s.x - 3, s.x]) await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: s.y });
    this.note('pointed at ' + (words || sel));
    await sleep(250);
  }
  /** The other mouse button. */
  async rightClick(sel, words, options) {
    await this.hover(sel, words, options);
    const { x, y } = await this.spot(sel, words, options), at = { x, y, button: 'right', clickCount: 1 };
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
    this.did[this.did.length - 1] = 'right-clicked ' + (words || sel);
    await sleep(150);
  }
  /** Turn the mouse wheel over something. */
  async wheel(sel, down) {
    let s = await this.spot(sel);
    for (let i = 0; i < 3 && !s?.on; i++) { await sleep(250); s = await this.spot(sel); }   // it can be drawn anew in the very moment it is measured
    if (!s || !s.on) throw new CannotDo(sel + ' cannot be scrolled: it is ' + (s ? 'covered by ' + s.cover : 'not on the screen'));
    this.note('scrolled ' + sel);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: s.x, y: s.y });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: s.x, y: s.y, deltaX: 0, deltaY: down });
  }
  /** Press a key; held: keep it down that many milliseconds, repeating like a real keyboard, or less once until() is true. */
  async press(key, { ctrl = false, shift = false, held = 0, until = null } = {}) {
    const [code, vk, text] = KEYS[key] || ['Key' + key.toUpperCase(), key.toUpperCase().charCodeAt(0), ctrl ? undefined : key];
    const ev = { key, code, windowsVirtualKeyCode: vk, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0), ...(text && !ctrl ? { text } : {}) };
    this.note((held ? 'held ' : 'pressed ') + key);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...ev });
    for (const t0 = Date.now(); held && Date.now() - t0 < held && !(until && await until());) { await sleep(40); await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: true, ...ev }); }
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  }
  /** Type at the keyboard into whatever has the focus, one key at a time. */
  async type(words) {
    const box = `(() => { const e = document.activeElement; return e && (e.matches('input,textarea') ? e.value : e.isContentEditable ? e.innerText : null); })()`;
    const before = await this.js(box);
    if (before === null) throw new CannotDo('nothing on the screen takes the typing');
    this.note('typed "' + words.slice(0, 40) + '"');
    const sent = [];
    for (const ch of words) {
      const vk = /[a-z0-9 ]/i.test(ch) ? ch.toUpperCase().charCodeAt(0) : 0;
      sent.push(this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, windowsVirtualKeyCode: vk }), this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, windowsVirtualKeyCode: vk }));
    }
    await Promise.all(sent);
  }
  /** Click into a box, clear it, and type. */
  async fill(sel, words, options) {
    await this.click(sel, null, options);
    if (await this.js(`!!(document.activeElement && document.activeElement.value)`)) { await this.press('a', { ctrl: true }); await this.press('Delete'); }
    await this.type(words);
  }

  /* ---- verdicts ---- */

  /** One check. A red one keeps a picture of the screen and says what was done just before. */
  async check(ref, name, pass, detail) {
    if (!pass) { detail = (detail ? detail + ' · ' : '') + 'after: ' + this.did.slice(-4).join(', '); await this.picture('_FAIL-' + this.id + '-' + (++this.shots)); }
    return this.A.ok(name, pass, detail, false, ref);
  }
  /** Checks that need the same steps. A step that cannot be done blocks every check of the group that has no verdict yet. */
  async part(checks, steps) {
    const before = this.A.results.length;
    try { await steps(); }
    catch (e) {
      const judged = new Set(this.A.results.slice(before).map(r => r.name));
      const why = (e instanceof CannotDo ? '' : 'the check itself broke: ') + (e && e.message || e) + ' · after: ' + this.did.slice(-4).join(', ');
      await this.picture('_BLOCKED-' + this.id + '-' + (++this.shots));
      const open = checks.filter(([, name]) => !judged.has(name)), last = checks[checks.length - 1];
      for (const [ref, name] of open.length ? open : [[last[0], 'What follows after: ' + last[1]]]) this.A.blocked(name, why, ref);   // a step that fails after its check is said too
    }
  }
  async picture(name) { try { if (this.cdp) await capture(this.cdp, this.outDir, name); } catch (_) {} }

  /* ---- COMMS, which every journey uses ---- */

  words() { return this.js(`document.getElementById('chat-input').value`); }
  chatOpen() { return this.js(`(() => { const w = Workstreams.active(); return w ? { id: w.id, title: Workstreams.titleOf(w), agent: w.agentId || 'agent' } : null; })()`); }
  /** Show an agent's chats in the crew list. A press on a row that is already open would fold them away, so its arrow is read first. */
  async unfold(agent) {
    const open = `[...document.querySelectorAll('#crew .crew-row')].some(r => r.innerText.toUpperCase().includes(${J(agent)}) && r.getAttribute('aria-expanded') === 'true')`;
    for (let i = 0; i < 2 && !(await this.js(open)); i++) { await this.click('#crew .crew-row', agent, { left: true }); await this.until(open, 2000); }
  }
  /** Open a chat by its name in the crew list, opening its agent's chats first when they are folded away. */
  async openChat(title, agent) {
    const open = `Workstreams.active() && Workstreams.titleOf(Workstreams.active()) === ${J(title)}`;
    if (await this.js(open)) return;
    if (!(await this.sees('.ws-row .ws-title', title, { exact: true }))) await this.unfold(agent);
    await this.click('.ws-row .ws-title', title, { exact: true, left: true });
    this.did[this.did.length - 1] = 'opened the chat "' + title + '"';
    if (!(await this.until(open, 4000))) throw new CannotDo(`the chat "${title}" did not open`);
    await sleep(150);
  }
  /** Say something in the chat that is open and wait for the scripted answer. */
  async say(words, { answer = ANSWER, ms = 15000 } = {}) {
    const seen = `[...document.querySelectorAll('#chat-log')].map(e => e.innerText).join('').split(${J(answer)}).length`;
    const before = answer && await this.js(seen);
    await this.fill('#chat-input', words);
    await this.press('Enter');
    if (answer && !(await this.until(`${seen} > ${before}`, ms))) throw new CannotDo('no answer came to "' + words + '"');
  }
  /** Attach a file with the paperclip and the system's file window. */
  async attach(file, contents) {
    const path = join(this.files, file); writeFileSync(path, contents);
    const picked = new Promise((done, fail) => { this.picking = { files: [path], done, fail }; });
    await this.click('#chat-attach');
    await Promise.race([picked, sleep(6000).then(() => { if (this.picking) throw new CannotDo('the paperclip opened no file window'); })]);
    this.note('attached ' + file);
    if (!(await this.until(`[...document.querySelectorAll('.chat-attach-chip')].some(c => c.innerText.includes(${J(file)}) && !/uploading/i.test(c.innerText))`, 6000))) throw new CannotDo(file + ' never showed up in the message box');
  }
  attached() { return this.read('.chat-attach-chip'); }
}

/* ═══════════════════════════ seeds: stations somebody has been using ═══════════════════════════ */

export const NOVA = { id: 'agent', name: 'NOVA', color: '#5ad0ff' };
export const RHEA = { id: 'rhea', name: 'RHEA', color: '#e8a63e', purpose: 'Write and tidy short texts.' };

const stationCode = (...file) => createRequire(import.meta.url)(join(CODE_DIR, ...file));
/** Schedules saved hoursAgo, with scheduling switched on or off. when: the words a person types, such as "every day" or "in 1h". */
function schedules(workspace, jobs, on = true) {
  const cron = stationCode('sidecar', 'cron.js'), store = stationCode('sidecar', 'cron-store.js');
  const saved = jobs.reduce((all, { when, hoursAgo = 0, paused = false, ...job }) => {
    const now = Date.now() - hoursAgo * 36e5, more = store.createJob(all, { model: MODEL, provider: 'openrouter', ...job, schedule: cron.parseSchedule(when, now) }, { now });
    return paused ? store.pauseJob(more, job.id) : more;
  }, []);
  writeFileSync(join(workspace, 'cron.jobs.json'), JSON.stringify(store.toEnvelope(saved)));
  writeFileSync(join(workspace, 'cron.armed.json'), JSON.stringify({ version: 1, armed: on }));
}
/** A station with this crew, these chats and these schedules. rooms(st) furnishes it through the app's own floor-plan code. */
export function lived({ crew = [], chats = [], jobs = null, scheduling = true, rooms = null, patch = null }) {
  return (workspace) => {
    materializeSeedWorkspace(workspace, MODEL);
    const file = join(workspace, 'agent.save.json'), save = JSON.parse(readFileSync(file, 'utf8')), doc = save.doc, now = Date.now();
    const docs = (a) => ({ identity: `You are ${a.name}, a crew member of this station.`, purpose: a.purpose, manual: 'Keep replies brief.', context: 'Works for the Commander of this station.' });
    doc.agents = crew.map(a => ({ skin: 'blank', model: MODEL, provider: 'openrouter', personaId: 'worker-homie', role: 'specialist', approvalMode: 'ask', specialtyId: null, createdAt: now - 9e6, docs: docs(a), stats: doc.agent.stats, ...a }));
    doc.workstreams = chats.map((c, i) => ({ id: c.id, title: c.title, titleAuto: false, agentId: c.agent || 'agent', roomId: c.room || null, lane: 'active', kind: 'chat', pinned: false, createdAt: now - 6e6 - i * 6e5, updatedAt: now - 5e6 - i * 6e5,
      cost: { tokens: 0, usd: 0, calls: 0 }, history: (c.history || []).map(([role, content], n) => ({ role, content, ts: now - 6e6 - i * 6e5 + n * 1000 })) }));
    doc.generalId = doc.activeId = chats[0] ? chats[0].id : null;
    if (rooms) {
      const plan = stationCode('frontend', 'app', 'worldmodel.js').create(); rooms(plan, doc); doc.station = plan.serialize();
    }
    if (patch) patch(doc);
    writeFileSync(file, JSON.stringify(save));
    const rosterFile = join(workspace, 'agent.roster.json'), roster = JSON.parse(readFileSync(rosterFile, 'utf8'));
    for (const a of doc.agents) roster.agents.push({ agentId: a.id, name: a.name, system: a.docs.identity, model: a.model, provider: a.provider, role: a.purpose });
    writeFileSync(rosterFile, JSON.stringify(roster));
    if (jobs) schedules(workspace, jobs, scheduling);
  };
}
export const talk = (...lines) => lines.map((t, i) => [i % 2 ? 'assistant' : 'user', t]);

/* ═══════════════════════════ H1: a chat keeps its own words and files ═══════════════════════════ */

const DRAFT = 'Add the late fee before you send it', SECRET = 'Rhea only: the new prices are not public yet';

async function habitOwnWords(me) {
  await me.boot({ seed: lived({ crew: [RHEA], chats: [
    { id: 'ws_general', title: 'General', history: talk('Morning. Anything waiting?', 'Nothing is waiting.') },
    { id: 'ws_invoice', title: 'Harbor invoice', history: talk('Draft the invoice for the harbor job.', 'The invoice is drafted. Tell me what to change.') },
    { id: 'ws_menu', title: 'Bakery menu', agent: 'rhea', history: talk('Tidy the lunch menu.', 'The lunch menu is tidy.') }
  ] }) });
  await me.open();

  const LEFT = 'Words you typed and did not send are still there when you come back to the chat';
  const CHIP = 'A file attached in one chat does not show up in another agent’s chat';
  const SENT = 'A file attached for one agent is not sent to another';
  const KEPT = 'A file you attached is still in its chat when you come back';
  await me.part([['B7', CHIP], ['B7', SENT], ['B7', LEFT], ['B7', KEPT]], async () => {
    await me.openChat('Harbor invoice', 'NOVA');
    await me.attach('harbor-terms.txt', 'Harbor terms: 30 days, late fee 2 percent.\n');
    await me.fill('#chat-input', DRAFT);
    await me.openChat('Bakery menu', 'RHEA');
    const there = await me.attached();
    await me.check('B7', CHIP, !there, there ? 'RHEA’s chat shows ' + J(there) : 'RHEA’s chat shows no file');
    await me.say('Shorten the lunch section');
    const ask = me.model.asked.find(a => a.last.includes('Shorten the lunch section'));
    if (!ask) throw new CannotDo('RHEA’s message never reached the model');
    await me.check('B7', SENT, !/harbor-terms/.test(ask.all), /harbor-terms/.test(ask.all) ? 'RHEA was given harbor-terms.txt' : 'RHEA got the message without the file');
    await me.openChat('Harbor invoice', 'NOVA');
    const words = await me.words(), file = await me.attached();
    await me.check('B7', LEFT, words === DRAFT, 'the box holds ' + J(words));
    await me.check('B7', KEPT, /harbor-terms/.test(file), file ? 'the chat shows ' + J(file) : 'the chat shows no file');
  });

  const RECALL = '↑ brings back what you last sent in this chat';
  const DRAFT_SAFE = '↑ and ↓ never replace your draft with words from another chat';
  await me.part([['B9', RECALL], ['B9', DRAFT_SAFE]], async () => {
    await me.openChat('Bakery menu', 'RHEA');
    await me.say('Now the dinner section');
    await me.click('#chat-input');
    await me.press('ArrowUp');
    const back = await me.words();
    await me.check('B9', RECALL, back === 'Now the dinner section', 'the box shows ' + J(back));
    await me.openChat('Harbor invoice', 'NOVA');
    if ((await me.words()) !== DRAFT) await me.fill('#chat-input', DRAFT); else await me.click('#chat-input');
    await me.press('ArrowUp'); const up = await me.words();
    await me.press('ArrowDown'); const down = await me.words();
    await me.check('B9', DRAFT_SAFE, up === DRAFT && down === DRAFT, `after ↑ the box holds ${J(up)}, after ↓ ${J(down)}`);
  });

  const BLANK = 'A new chat starts empty, without words you typed for another agent';
  const OTHERS = 'What you typed for one agent is still in that agent’s chat after you start a new one';
  let rheaChat = null;
  await me.part([['B8', BLANK], ['B8', OTHERS]], async () => {
    const newChatFor = async (agent) => {
      const plus = `document.getElementById('ws-new').getAttribute('aria-label').includes(${J(agent)})`;
      for (let i = 0; i < 2 && !(await me.js(plus)); i++) { await me.click('#crew .crew-row', agent, { left: true }); await me.until(plus, 1500); }
      const was = (await me.chatOpen()).id;
      await me.click('#ws-new');
      if (!(await me.until(`Workstreams.activeId() !== ${J(was)}`, 4000))) throw new CannotDo('+ opened no new chat for ' + agent);
      await sleep(200);
    };
    await newChatFor('RHEA');
    rheaChat = (await me.chatOpen()).id;
    await me.fill('#chat-input', SECRET);
    await me.openChat('Harbor invoice', 'NOVA');
    await newChatFor('NOVA');
    const now = await me.chatOpen(), words = await me.words();
    await me.check('B8', BLANK, words === '' && now.agent === 'agent', `${now.agent === 'agent' ? 'NOVA' : now.agent}’s new chat holds ${J(words)}`);
    const home = await me.js(`(() => { const w = Workstreams.get(${J(rheaChat)}); return w ? (w.agentId || 'agent') : null; })()`);
    let mine = null;
    if (home === 'rhea') {
      const row = `.ws-row[data-id="${rheaChat}"],.ws-row[data-session="${rheaChat}"]`;
      if (!(await me.sees(row))) await me.unfold('RHEA');
      await me.click(row, null, { left: true });
      await me.until(`Workstreams.activeId() === ${J(rheaChat)}`, 4000); await sleep(150);
      mine = await me.words();
    }
    await me.check('B8', OTHERS, mine === SECRET, home === 'rhea' ? 'RHEA’s chat holds ' + J(mine) : 'RHEA’s chat was handed to NOVA');
    if (mine !== SECRET) rheaChat = null;
  });

  const REOPEN = 'Words you did not send are still there after you close StarNet and open it again';
  const REFILE = 'A file you did not send is still there after reopening, or the chat asks you to attach it again';
  const ONLY = 'After reopening, no chat holds words that were typed in another';
  await me.part([['B11', REOPEN], ['B11', REFILE], ['B11', ONLY]], async () => {
    await me.openChat('Harbor invoice', 'NOVA');
    if (!/harbor-terms/.test(await me.attached())) await me.attach('harbor-terms.txt', 'Harbor terms: 30 days, late fee 2 percent.\n');
    if ((await me.words()) !== DRAFT) await me.fill('#chat-input', DRAFT);
    await sleep(1500);
    await me.reopen();
    await me.openChat('Harbor invoice', 'NOVA');
    const words = await me.words(), file = await me.attached(), panel = await me.read('#chat-panel');
    await me.check('B11', REOPEN, words === DRAFT, 'the box holds ' + J(words));
    const told = /attach[^.\n]*again|again[^.\n]*attach/i.test(panel);
    await me.check('B11', REFILE, /harbor-terms/.test(file) || told, file ? 'the chat shows ' + J(file) : told ? 'the chat asks for the file again' : 'the chat shows no file and says nothing about it');
    await me.openChat('Bakery menu', 'RHEA');
    const other = await me.words(), otherFile = await me.attached();
    await me.check('B11', ONLY, other !== DRAFT && other !== SECRET && !otherFile, `RHEA’s chat holds ${J(other)}${otherFile ? ' and ' + J(otherFile) : ''}`);
  });
}

/* ═══════════════════════════ H2: Work keeps what you typed and whose result is whose ═══════════════════════════ */

const BRIEF = 'Weekly brief', DIGEST = 'Daily digest';

/** Two rooms: NOVA on the bridge, RHEA in CODE LAB with a saved two-step workflow, both steps hers, and a conveyor on the floor. */
const twoRoomsAnd = (more) => lived({ crew: [RHEA],
  chats: [{ id: 'ws_general', title: 'General', history: talk('Morning. Anything waiting?', 'Nothing is waiting.') }, { id: 'ws_menu', title: 'Bakery menu', agent: 'rhea', history: talk('Tidy the lunch menu.', 'The lunch menu is tidy.') }],
  rooms(st) {
    const put = (t, x, y) => st.addProp({ t, x, y }).id;
    st.renameRoom(st.spawnRoomId(), 'MAIN BRIDGE');
    st.placeHallway({ rect: { x1: 18, y1: 4, x2: 20, y2: 6 } });
    const lab = st.addRoom({ kind: 'lab', name: 'CODE LAB', rect: { x1: 21, y1: 0, x2: 36, y2: 10 } }).id;
    st.assignDesk(put('desk', 4, 2), 'agent'); st.assignDesk(put('desk', 24, 2), 'rhea');
    const inbox = put('intake', 23, 7), bay = put('bay', 27, 7), outbox = put('outbox', 32, 7);
    st.setPropLabel(inbox, DIGEST); st.assignPropAgent(bay, 'rhea'); st.setPropBrief(bay, 'Summarize the notes.');
    st.connectBelt(inbox, bay); st.connectBelt(bay, outbox);
    st.setWorkflows([{ id: 'wf_a1b2c3d4e5f6a1b2c3d4e5f6', name: BRIEF, room: lab, mode: 'saved', tasks: [{ aid: 'rhea', text: 'Draft the weekly brief from the notes.' }, { aid: 'rhea', text: 'Check the brief and fix mistakes.' }] }], true);
  }, ...more });
const twoRooms = twoRoomsAnd({});

/** Get to a workflow in WORK from wherever the person is. formerly: a name its open page may still show. */
async function openWorkflow(me, name, { formerly = name } = {}) {
  const words = [name.toLowerCase(), formerly.toLowerCase()];
  const strip = `[...document.querySelectorAll('.ws-strip')].find(s => s.checkVisibility() && !s.closest('.term-closing'))`;
  const here = `(() => { const s = ${strip}; return !!s && !!s.querySelector('[data-pos]') && [...s.querySelectorAll('#ws-name,.ws-toolbar strong')].some(e => ${J(words)}.includes((e.value || e.innerText || '').trim().toLowerCase())); })()`;
  const row = `[...document.querySelectorAll('.ws-strip [data-route]')].some(e => e.checkVisibility() && e.innerText.toLowerCase().includes(${J(words[0])}))`;
  for (let i = 0; i < 3; i++) {
    if (await me.js(here)) return;
    if (!(await me.js(`!!${strip}`))) await me.click('#bb-work');
    else if (!(await me.js(row)) && await me.sees('.ws-strip [data-strip="home"]')) await me.click('.ws-strip [data-strip="home"]');
    if (!(await me.until(`${here} || ${row}`, 2500)) && await me.sees('.ws-strip [data-strip="scope"]', 'All rooms')) { await me.click('.ws-strip [data-strip="scope"]', 'All rooms'); await me.until(row, 2500); }
    if (await me.js(row)) await me.click('.ws-strip [data-route]', name);
    await me.until(here, 3000);
  }
  if (!(await me.js(here))) throw new CannotDo(`the workflow "${name}" could not be opened in Work`);
}
const inboxText = (me) => me.js(`document.querySelector('#ws-run-input')?.value ?? null`);
async function openInbox(me, name) {
  await openWorkflow(me, name);
  if (!(await me.sees('#ws-run-input'))) await me.click('.ws-strip [data-strip="inbox"]');
  if (!(await me.until(`document.querySelector('#ws-run-input')`, 3000))) throw new CannotDo('the Inbox of "' + name + '" did not open');
}
const tiles = (me) => me.js(`[...document.querySelectorAll('.ws-strip [data-pos]')].map(e => e.innerText.replace(/\\s+/g, ' ').trim())`);
/** Open one step's Output and read it. */
async function stepOutput(me, i) {
  if (!(await me.js(`document.querySelector('.ws-strip [data-pos="${i}"]')?.getAttribute('aria-pressed') === 'true' && !!document.querySelector('.ws-strip [data-strip="step"]')`))) await me.click(`.ws-strip [data-pos="${i}"]`);
  await me.click('.ws-strip [data-strip="step"]');
  const text = await me.untilThat(async () => { const now = await me.read('.ws-value'); return now && !/^(loading|reading)/i.test(now) && now; }, 4000);
  if (!text) throw new CannotDo('the Output of step ' + (i + 1) + ' could not be read');
  return text;
}
async function pickRoom(me, name) {
  if (await me.sees('[data-cf=back]')) await me.click('[data-cf=back]');
  await me.click('[data-cf=rooms]');
  await me.click('[data-cf=room]', name);
  const picked = name === 'ALL ROOMS' ? 'RoomScope.activeRoomId() === null' : `RoomScope.activeRoomObj()?.name === ${J(name)}`;
  if (!(await me.until(picked, 3000))) throw new CannotDo('the room ' + name + ' was not picked');
}

async function openBuild(me) {
  await me.click('#bb-build');
  if (!(await me.until(`document.querySelector('#refit-done')?.checkVisibility()`, 6000))) throw new CannotDo('Build did not open');
  await sleep(400);
  if (await me.sees('#refit-guide-go')) await me.click('#refit-guide-go');
}
/** Click something on the Build floor. The floor is one canvas, so its own map says where the object is on the screen. */
async function clickFloor(me, kind) {
  const at = await me.js(`(() => { const p = App.station().props().find(p => p.t === ${J(kind)}), e = p && Build.__test__._tileEvent([p.x + (p.w >> 1), p.y + (p.h >> 1)]); return e ? { x: e.clientX, y: e.clientY } : null; })()`);
  if (!at) throw new CannotDo('there is no ' + kind + ' on the floor');
  me.note('clicked the ' + kind + ' on the floor');
  await me.mouse(at.x, at.y);
  await sleep(300);
}

async function habitWork(me) {
  const MARCH = 'Only the March numbers', CHECKED = 'CHECKED: two numbers fixed.';
  const LONG = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of the draft: sales were steady and the harbor job is on time.`).join('\n\n');
  let previewed = moment(), checked = moment();
  await me.boot({ seed: twoRooms });
  me.model.script((ask) => /"instruction"/.test(ask.last) ? { say: 'Preview of the draft.', until: previewed.when }
    : /Draft the weekly brief/.test(ask.last) ? { say: LONG, step: 4000 } : /Check the brief/.test(ask.last) ? { say: CHECKED, until: checked.when } : null);
  await me.open();

  const STAYS = 'Searching your crew does not close the workflow you have open';
  const TESTS = 'Searching your crew does not stop a test that is running';
  await me.part([['B2', STAYS], ['B2', TESTS]], async () => {
    await pickRoom(me, 'CODE LAB');
    await openInbox(me, BRIEF);
    await me.fill('#ws-run-input', MARCH);
    await me.click('.ws-strip [data-pos="0"]');
    await me.click('.ws-strip [data-strip="test-here"]');
    await me.click('.ws-strip [data-strip="go-test"]');
    if (!(await me.until(`document.querySelector('.ws-strip [data-strip="stop-test"]')`, 5000)) || !(await me.untilThat(() => me.model.asked.some(a => /"instruction"/.test(a.last)), 5000))) throw new CannotDo('the step test did not start');
    await me.click('#ws-search');
    await me.type('menu');
    await me.press('Escape');
    await sleep(500);
    const open = (await tiles(me)).length === 2;
    await me.check('B2', STAYS, open, open ? 'Weekly brief is still open' : 'Work went back to its list: ' + J((await me.read('.ws-strip')).slice(0, 60)));
    previewed.now();
    const done = open && await me.until(`(document.querySelector('.ws-value')?.innerText || '').includes('Preview of the draft.')`, 6000);
    await me.check('B2', TESTS, !!done, done ? 'the test finished and shows its reply' : 'the test never showed a reply');
  });

  const INBOX = 'Text in a workflow’s Inbox is still there when you come back, whichever way you left';
  await me.part([['B1', INBOX]], async () => {
    const ways = {
      '‹ Work': () => me.click('.ws-strip [data-strip="home"]'),
      'the WORK key': () => me.click('#bb-work'),
      'Escape': async () => { await me.press('Escape'); await sleep(200); await me.press('Escape'); },
      'another window': async () => { await me.click('#bb-crew'); await me.until(`[...document.querySelectorAll('#terms .term')].filter(e => e.checkVisibility()).length > 1`, 3000); await me.click('.term button', 'Close CREW'); },
      'another room': async () => { await pickRoom(me, 'MAIN BRIDGE'); await sleep(300); await pickRoom(me, 'CODE LAB'); }
    };
    const lost = [], kept = [];
    for (const [way, leave] of Object.entries(ways)) {
      if (!(await me.js(`RoomScope.activeRoomId()`))) await pickRoom(me, 'CODE LAB');
      await openInbox(me, BRIEF);
      if ((await inboxText(me)) !== MARCH) await me.fill('#ws-run-input', MARCH);
      await me.click('.ws-strip [data-pos="0"]');          // a look at the first step, then away
      await leave(); await sleep(400);
      await openInbox(me, BRIEF);
      ((await inboxText(me)) === MARCH ? kept : lost).push(way);
    }
    await me.check('B1', INBOX, !lost.length && kept.length === 5, `${lost.length ? 'gone after: ' + lost.join(', ') + ' · ' : ''}still there after: ${kept.join(', ') || 'none of them'}`);
  });

  const SCROLL = 'A long result stays where you scrolled to while the workflow is still running';
  const OWN = 'When you remove a step, the step after it keeps its own result';
  const NEVER = 'A step that never ran shows no tick and no result';
  await me.part([['E7', SCROLL], ['C1', OWN], ['C1', NEVER]], async () => {
    await openInbox(me, BRIEF);
    if (!(await inboxText(me))) await me.fill('#ws-run-input', MARCH);
    await me.click('.ws-strip [data-strip="start-run"]');
    if (!(await me.until(`/✓/.test(document.querySelector('.ws-strip [data-pos="0"]')?.innerText || '')`, 12000))) throw new CannotDo('the first step never finished: ' + J(await tiles(me)));
    await stepOutput(me, 0);
    if (!(await me.until(`document.querySelector('.ws-value')?.scrollHeight > 1500`, 4000))) throw new CannotDo('the first step shows no long result');
    // the furthest the result was ever scrolled, seen the moment it happens
    await me.js(`(() => { window.__habitFar = 0; document.addEventListener('scroll', e => { if (e.target.matches?.('.ws-value')) window.__habitFar = Math.max(window.__habitFar, Math.round(e.target.scrollTop)); }, true); })()`);
    let was = 0;
    for (let i = 0; i < 3 && !was; i++) { await me.wheel('.ws-value', 600); was = await me.until('window.__habitFar > 200 && window.__habitFar', 2000); }
    if (!was) throw new CannotDo('the result did not scroll');
    // the window refreshes itself every 2.5 seconds while a run is going: wait for two of those
    const top = `Math.round(document.querySelector('.ws-value')?.scrollTop ?? -1)`;
    const jumped = await me.until(`${top} < 100 && 'to ' + ${top}`, 5600);
    const going = await me.js(`/Working/.test(document.querySelector('.ws-strip [data-pos="1"]')?.innerText || '')`);
    if (!jumped && !going) throw new CannotDo('the run ended before the result was read');
    await me.check('E7', SCROLL, !jumped, jumped ? `scrolled to ${was}, it jumped back ${jumped}` : `scrolled to ${was}, now at ${await me.js(top)}`);
    checked.now();
    if (!(await me.until(`/✓/.test(document.querySelector('.ws-strip [data-pos="1"]')?.innerText || '')`, 12000))) throw new CannotDo('the second step never finished: ' + J(await tiles(me)));
    const second = await stepOutput(me, 1);
    if (!second.includes(CHECKED)) throw new CannotDo('the second step does not show its result: ' + J(second.slice(0, 80)));

    const again = async () => { await me.click('.ws-strip [data-strip="home"]'); await openWorkflow(me, BRIEF); await me.until(`/✓/.test([...document.querySelectorAll('.ws-strip [data-pos]')].map(e => e.innerText).join(''))`, 3000); };
    const save = async () => { await me.click('.ws-strip [data-strip="save"]'); if (!(await me.until(`/Saved/.test(document.querySelector('.ws-strip')?.innerText || '') && !document.querySelector('.ws-strip [data-strip="save"]')`, 6000))) throw new CannotDo('the change was not saved: ' + J((await me.read('.ws-strip')).slice(0, 200))); };
    await me.click('.ws-strip [data-pos="0"]');
    await me.click('.ws-strip [data-strip="change-agent"]');
    await me.click('.ws-strip [data-strip="remove"]');
    await save(); await again();
    if ((await tiles(me)).length !== 1) throw new CannotDo('the first step was not removed: ' + J(await tiles(me)));
    const left = await stepOutput(me, 0);
    await me.check('C1', OWN, left.includes(CHECKED), `“Check the brief” ran and said ${J(CHECKED)}. It now shows ${J(left.slice(0, 60))}`);
    await me.click('.ws-strip [data-strip="add"]');
    await me.fill('#ws-purpose', 'Send it to the board.');
    await save(); await again();
    const now = await tiles(me), fresh = await stepOutput(me, 1);
    await me.check('C1', NEVER, now.length === 2 && !/✓/.test(now[1]) && !/CHECKED|of the draft/.test(fresh), `“Send it to the board” was just added. Its tile says ${J(now[1])} and its Output ${J(fresh.slice(0, 60))}`);
  });

  const KEPT = 'Instructions you typed in Work are still there after the workflow changed in Build';
  const SAVES = 'Instructions you typed in Work can be saved after the workflow changed in Build';
  await me.part([['D4', KEPT], ['D4', SAVES]], async () => {
    const TYPED = 'Summarize the notes in five bullets.', RENAMED = 'Monday digest';
    await openWorkflow(me, DIGEST);
    await me.fill('#ws-purpose', TYPED);
    await me.click('.ws-strip [data-strip="home"]');
    await me.click('#bb-work');
    await openBuild(me);
    await clickFloor(me, 'intake');
    await me.fill('#wf-name', RENAMED);
    await me.press('Enter');
    await me.click('#refit-done');
    if (!(await me.until(`App.station().props().some(p => p.label === ${J(RENAMED)}) && !document.querySelector('#refit-done')?.checkVisibility()`, 5000))) throw new CannotDo('the workflow was not renamed in Build');
    await openWorkflow(me, RENAMED, { formerly: DIGEST });
    const typed = await me.js(`document.querySelector('#ws-purpose')?.value`);
    await me.check('D4', KEPT, typed === TYPED, 'the box holds ' + J(typed));
    if (typed !== TYPED) await me.fill('#ws-purpose', TYPED);
    await me.click('.ws-strip [data-strip="save"]');
    const now = () => me.js(`(() => { const all = App.station().props(); return { step: all.find(p => p.t === 'bay').brief, name: all.find(p => p.t === 'intake').label }; })()`);
    await me.until(`App.station().props().find(p => p.t === 'bay').brief === ${J(TYPED)} || /changed|couldn|not placed/i.test(document.querySelector('.ws-strip [role="alert"]')?.innerText || '')`, 5000);
    const saved = await now(), said = await me.read('.ws-strip [role="alert"]');
    await me.check('D4', SAVES, saved.step === TYPED && saved.name === RENAMED, saved.step === TYPED ? `saved; the workflow is called ${J(saved.name)}` : 'not saved. Work says ' + J(said));
  });
}

/* ═══════════════════════════ H3: access is what the screen says it is ═══════════════════════════ */

async function habitAccess(me) {
  const MAIL = 'Sort the morning mail.';
  await me.boot({ seed: lived({ crew: [RHEA],
    chats: [{ id: 'ws_general', title: 'General', history: talk('Morning. Anything waiting?', 'Nothing is waiting.') }, { id: 'ws_menu', title: 'Bakery menu', agent: 'rhea', history: talk('Tidy the lunch menu.', 'The lunch menu is tidy.') }],
    jobs: [{ id: 'job_mail', name: 'Morning mail', prompt: MAIL, agentId: 'rhea', when: 'every day', unattendedGrants: ['workbench', 'connectors'] }] }) });
  await me.open();
  const level = () => me.js(`(document.querySelector('.settings-console .access-state')?.textContent || '').trim()`);
  const settled = () => me.untilThat(async () => { const l = await level(); return l && !/CHECKING|SAVING|PENDING|PREVIEW|UNAVAILABLE/.test(l) && l; }, 12000);
  const permissions = async () => {
    if (!(await me.sees('.term button', 'PERMISSIONS'))) await me.click('#bb-system');
    await me.click('.term button', 'PERMISSIONS');
    if (/UNVERIFIED/.test(await settled() || '')) await me.click('.term button', 'CHECK AGAIN');
    const now = await settled();
    if (!now || /UNVERIFIED/.test(now)) throw new CannotDo('PERMISSIONS shows no access level: ' + J(now || await level()));
    return now;
  };
  /** What the agent was told about its own access with this message. */
  const told = async (words) => {
    await me.say(words);
    const ask = me.model.asked.find(a => a.last.includes(words) && a.tools.length);
    if (!ask) throw new CannotDo('the message never reached the model');
    return /AUTHORITY — FULL POWER/.test(ask.system) ? 'full' : /APPROVAL — ASK FIRST/.test(ask.system) ? 'ask' : 'nothing';
  };
  const TOLD = { full: 'the agent was told it has Full Access and must not ask', ask: 'the agent was told to ask first', nothing: 'the agent was told nothing about its access' };

  const WAITS = 'The question about Full Access waits until you answer it';
  const WHY = 'When a change of access is refused, StarNet says why, not that you cancelled it';
  const RAISED = 'With the right code your crew has the access you chose';
  await me.part([['C4', WAITS], ['C4', WHY], ['C4', RAISED]], async () => {
    const first = await permissions();
    const ask = async () => { if (!(await me.sees('[data-access-confirm]'))) await me.click('.term button[data-posture]', 'FULL ACCESS'); };
    await ask();
    if (!(await me.sees('[data-access-confirm]'))) throw new CannotDo('FULL ACCESS asked nothing');
    const t0 = Date.now(), gone = await me.untilThat(async () => !(await me.read('[data-access-confirm]')), 6000);
    await me.check('C4', WAITS, !gone, gone ? `it went away by itself after ${Math.round((Date.now() - t0) / 1000)} seconds, and access was ${await level()} again` : 'it was still there after six seconds');
    await ask();
    let asked = '';
    me.typesIntoPrompt = (m) => { asked = m; return '000000'; };   // a mistyped code
    await me.click('[data-access-confirm]');
    const why = await me.untilThat(() => me.read('.settings-console .access-error'), 5000);
    if (!asked) throw new CannotDo('StarNet never asked for the code');
    if (!why && (await level()) === 'FULL ACCESS') throw new CannotDo('a wrong code was accepted');
    await me.check('C4', WHY, !!why && !/cancel/i.test(why), 'after a mistyped code it says ' + J(why || ''));
    await ask();
    me.typesIntoPrompt = (m) => me.deskCode(m);
    await me.click('[data-access-confirm]');
    const now = await me.untilThat(async () => (await level()) === 'FULL ACCESS', 6000);
    await me.check('C4', RAISED, !!now, `access was ${first}, now it is ${await level()}`);
    if (!now) throw new CannotDo('the crew never got Full Access');
  });

  const UP = 'After you give an agent Full Access, its next message tells it so';
  await me.part([['C7', UP]], async () => {
    await me.openChat('Bakery menu', 'RHEA');
    const was = await told('Shorten the lunch section');
    await me.check('C7', UP, was === 'full', TOLD[was]);
  });

  const KNOWN = 'After you rename an agent, PERMISSIONS still shows your crew’s access';
  await me.part([['C3', KNOWN]], async () => {
    const before = await permissions();
    await me.click('#bb-crew');
    await me.click('#ag-rename-btn');
    await me.fill('#ag-rename-in', 'RHONA');
    await me.press('Enter');
    if (!(await me.until(`App.agents().some(a => a.name === 'RHONA')`, 3000))) throw new CannotDo('the agent could not be renamed');
    await me.click('.term button', 'Close CREW');
    await settled(); await sleep(1500);
    const after = await settled(), real = await me.js(`Harness.api.get('/api/execution-profiles').then(t => t.agents.every(a => a.profile.approvalMode === 'full'))`);
    if (!real) throw new CannotDo('the crew does not have Full Access any more');
    await me.check('C3', KNOWN, after === before, `before it said ${before}, now ${after || 'nothing'}. The station still gives the whole crew Full Access`);
  });

  const DOWN = 'After you take Full Access back, its next message tells it so';
  await me.part([['C7', DOWN]], async () => {
    await permissions();
    await me.click('.term button[data-posture]', 'CHECK WITH ME');
    if (!(await me.untilThat(async () => (await level()) === 'CHECK WITH ME', 5000))) throw new CannotDo('access could not be lowered: ' + (await level()));
    const was = await told('Now the dinner section');
    await me.check('C7', DOWN, was === 'ask', TOLD[was]);
  });

  // the schedule was allowed the terminal and connected accounts when its agent still had its old name
  const SHOWS = 'A schedule shows the access its next run really gets';
  const IMAGES = 'ALLOW IMAGES gives a schedule images and nothing else';
  await me.part([['C6', SHOWS], ['C6', IMAGES]], async () => {
    await me.click('.term button', 'Close SYSTEM');
    await me.click('#bb-work'); await me.click('.term button', 'Automations'); await me.click('.term button', 'Schedules');
    if (!(await me.until(`document.querySelector('.mc-row')?.checkVisibility()`, 6000))) throw new CannotDo('the schedule is not in the list');
    if (await me.js(`App.agents().some(a => a.approvalMode === 'full')`)) throw new CannotDo('the crew still has Full Access, so its schedules have too');
    const row = async () => { await me.untilThat(() => me.read('.mc-row .rt-grants'), 3000); return me.read('.mc-row .rt-grants'); };   // the page fades in: give it time to say something
    const runNow = async () => {
      const from = me.model.asked.length;
      await me.click('.mc-row button', 'RUN NOW');
      const ask = await me.untilThat(() => me.model.asked.slice(from).find(a => a.all.includes(MAIL) && a.tools.length), 10000);
      if (!ask) throw new CannotDo('RUN NOW never reached the model');
      if (!(await me.until(`!/running/.test(document.querySelector('.mc-row')?.innerText || 'running')`, 8000))) throw new CannotDo('the schedule never finished');
      return ask.tools.filter(t => /shell|terminal|code_run/.test(t));
    };
    const says = await row(), had = await runNow();
    const active = /terminal/.test(says) && !/paused|review|without|withheld|confirm/i.test(says);
    await me.check('C6', SHOWS, active === had.length > 0, `it shows ${J(says)}, and its run ${had.length ? 'could use ' + had.join(', ') : 'had no terminal'}`);

    const questions = [];
    me.typesIntoPrompt = (m) => { questions.push(m); return me.deskCode(m); };
    for (let i = 0; i < 5 && !(await me.untilThat(() => me.sees('.mc-row button', 'ALLOW IMAGES'), i ? 1500 : 100)); i++) await me.click('.mc-row summary', 'MANAGE');   // a redraw after the run folds it shut again
    await me.click('.mc-row button', 'ALLOW IMAGES'); await me.click('.mc-row button', 'CONFIRM IMAGES');
    if (!(await me.until(`/images/.test(document.querySelector('.mc-row .rt-grants')?.innerText || '')`, 6000))) throw new CannotDo('images could not be allowed: ' + J(await me.read('#toast-stack')));
    const has = await runNow(), named = questions.some(q => /terminal \(|run commands/i.test(q));
    await me.check('C6', IMAGES, !has.length || named, !has.length ? 'images are allowed, and the next run still has no terminal'
      : named ? 'the terminal came back too, and StarNet had asked about it' : 'StarNet asked only about images, and the next run could also use ' + has.join(', '));
  });
}

/* ═══════════════════════════ H4: what runs by itself, and when ═══════════════════════════ */

async function openSchedules(me) {
  if (await me.sees('.rt-switch')) return;
  await me.click('#bb-work');
  const key = await me.untilThat(async () => (await me.sees('.term button', 'Schedules')) ? 'Schedules' : (await me.sees('.term button', 'Automations')) && 'Automations', 6000);   // Work opens where it was left
  if (key !== 'Schedules') await me.click('.term button', 'Automations');
  await me.click('.term button', 'Schedules');
  if (!(await me.untilThat(async () => (await me.read('.rt-switch .brief-k')) && me.read('.mc-row'), 6000))) throw new CannotDo('the list of schedules did not open');
}

async function habitSchedules(me) {
  const HARBOR = 'Harbor reminder', BOARD = 'Board note';
  await me.boot({
    seed: twoRoomsAnd({ jobs: [
      { id: 'job_harbor', name: HARBOR, prompt: 'Write the harbor reminder.', agentId: 'rhea', when: 'in 1h', hoursAgo: 3, paused: true },   // paused in time: its date went by
      { id: 'job_board', name: BOARD, prompt: 'Write the board note.', agentId: 'rhea', when: 'in 2h' }] }),
    env: { STARNET_TRIGGER_POLL_MS: '300', STARNET_TRIGGER_SETTLE_MS: '300' }   // it looks at a watched folder three times a second
  });
  await me.open();

  const OLD = 'Changing what a folder rule looks for does not set off the older files it had skipped';
  const NEW = 'After you change a folder rule, a file that fits it and arrives later does run';
  await me.part([['A4', OLD], ['A4', NEW]], async () => {
    const folder = join(me.home, 'Home', 'Scans'), photos = ['photo-1.txt', 'photo-2.txt', 'photo-3.txt'];
    mkdirSync(folder);
    const drop = (name, daysOld = 0) => { const file = join(folder, name), at = new Date(Date.now() - daysOld * 864e5); writeFileSync(file, 'The words of ' + name); utimesSync(file, at, at); };
    const ranOn = (names) => names.filter(name => me.model.asked.some(a => a.all.includes(name)));
    const saved = async (value) => {
      await me.fill('#lt-value', value);
      await me.click('#lt-save');
      if (!(await me.until(`(document.querySelector('#lt-folders .lt-row')?.innerText || '').includes(${J('“' + value + '”')}) && !document.querySelector('#lt-form')`, 6000))) throw new CannotDo('the folder rule was not saved: ' + J(await me.read('#lt-msg')));
    };
    await openBuild(me);
    await clickFloor(me, 'intake');
    await me.click('#lt-new-folder');
    await me.fill('#lt-path', folder);
    await me.click('#lt-add');
    await saved('invoice');
    for (const name of photos) drop(name, 7);
    drop('invoice-1.txt', 7);
    if (!(await me.untilThat(() => ranOn(['invoice-1.txt']).length, 12000))) throw new CannotDo('the rule never ran on a file it looks for: ' + J(await me.read('#lt-folders')));
    if (ranOn(photos).length) throw new CannotDo('the rule ran on files it does not look for');
    await me.click('#lt-folders button', 'EDIT');
    await saved('photo');
    await me.untilThat(() => ranOn(photos).length === photos.length, 5000);
    const woke = ranOn(photos);
    await me.check('A4', OLD, !woke.length, woke.length ? `the rule was changed from “invoice” to “photo”, and it ran on ${woke.join(', ')}, a week old` : 'three week-old photos stayed where they were');
    drop('photo-4.txt');
    const came = await me.untilThat(() => ranOn(['photo-4.txt']).length, 15000);
    await me.check('A4', NEW, !!came, came ? 'photo-4.txt ran' : 'nothing ran on photo-4.txt: ' + J(await me.read('#lt-folders')));
  });

  const MOVED = 'A one-off that you move and then run now still runs on its new date';
  const RAN = 'A one-off that you run now and then move still runs on its new date';
  await me.part([['A6', RAN], ['A6', MOVED]], async () => {
    if (await me.sees('#refit-done')) await me.click('#refit-done');
    await openSchedules(me);
    const row = (name) => `.mc-row[data-name="${name}"]`;
    const move = async (name) => {
      const form = '.rt-resched [data-mode="advanced"]';
      for (let i = 0; i < 5 && !(await me.untilThat(() => me.sees(form), i ? 1500 : 100)); i++) {   // the list redraws once more after a run, which closes a form that was just opened
        if (!(await me.sees(row(name) + ' button', 'RESCHEDULE'))) await me.click(row(name) + ' summary', 'MANAGE');
        await me.click(row(name) + ' button', 'RESCHEDULE');
      }
      await me.click(form);
      await me.fill('.rt-resched [data-sp-input]', 'in 7d');
      await me.click('.rt-resched [data-resched="save"]');
      if (!(await me.until(`!document.querySelector('.rt-resched')`, 6000))) throw new CannotDo('the new date was not saved: ' + J(await me.read('#toast-stack')));
    };
    const runNow = async (name, words) => {
      const from = me.model.asked.length;
      await me.click(row(name) + ' button', 'RUN NOW');
      if (!(await me.untilThat(() => me.model.asked.slice(from).some(a => a.all.includes(words)), 10000))) throw new CannotDo('RUN NOW never ran ' + name);
      if (!(await me.until(`(t => / last (?!never run)/.test(t) && !/running/.test(t))(document.querySelector(${J(row(name))})?.innerText || 'running')`, 8000))) throw new CannotDo(name + ' never finished: ' + J(await me.read(row(name))));
    };
    const planned = (says) => /● scheduled/.test(says) && /next in 7d/.test(says);
    /** Switch it on when it is not, and read what the list says about it, once it has settled. */
    const next = async (name) => {
      const says = async () => (await me.read(row(name))).replace(/\s+/g, ' ').replace(/ ▶ RUN NOW.*$/, '');
      if (/ ○ paused/.test(await says())) await me.click(row(name) + ' button', 'ENABLE');
      const now = (await me.untilThat(async () => { const t = await says(); return planned(t) && t; }, 4000)) || await says();
      if (!now) throw new CannotDo(name + ' is not in the list');
      return now;
    };
    await runNow(BOARD, 'Write the board note.');
    await move(BOARD);
    const board = await next(BOARD);
    await me.check('A6', RAN, planned(board), 'the list says ' + J(board));
    await move(HARBOR);
    await runNow(HARBOR, 'Write the harbor reminder.');
    const harbor = await next(HARBOR);
    await me.check('A6', MOVED, planned(harbor), 'moved to a week from now, run once by hand, switched on again: the list says ' + J(harbor));
  });

  const SAVE = 'Scheduling that you turned off stays off when you save a schedule';
  const AWAY = 'Scheduling that you turned off stays off when you turn on away work';
  await me.part([['A5', SAVE], ['A5', AWAY]], async () => {
    await openSchedules(me);
    const says = () => me.read('.rt-switch .brief-k');
    const leave = async () => { if (await me.sees('.term button', 'Close AUTOMATIONS')) await me.click('.term button', 'Close AUTOMATIONS'); };
    const later = async () => { await leave(); await openSchedules(me); return says(); };
    if (/IS ON/.test(await says())) await me.click('#rt-arm', 'TURN SCHEDULING OFF');
    if (!(await me.until(`/IS OFF/.test(document.querySelector('.rt-switch .brief-k')?.innerText || '')`, 5000))) throw new CannotDo('scheduling could not be turned off');
    await me.click('.auto-page-key', 'NEW SCHEDULE');
    await me.fill('#rt-name', 'Friday recap');
    await me.fill('#rt-prompt', 'Write the Friday recap.');
    await me.click('#rt-add');
    if (!(await me.until(`/✓ saved/.test(document.querySelector('#rt-msg')?.innerText || '')`, 6000))) throw new CannotDo('the schedule was not saved: ' + J(await me.read('#rt-msg')));
    const saved = await later();
    await me.check('A5', SAVE, /IS OFF/.test(saved), 'the page says ' + J(saved));
    if (!/IS OFF/.test(saved)) throw new CannotDo('scheduling is on again');
    await leave();
    await me.click('#bb-crew');
    await me.click('.ag-away');
    me.typesIntoPrompt = (m) => me.deskCode(m);
    await me.click('#ag-workshop-on');
    if (!(await me.until(`/^on —/.test(document.querySelector('#ag-workshop-msg')?.innerText || '')`, 6000))) throw new CannotDo('away work could not be turned on: ' + J(await me.read('#ag-workshop-msg')));
    const away = await later();
    await me.check('A5', AWAY, /IS OFF/.test(away), 'the page says ' + J(away));
  });
}

/* ═══════════════════════════ H5: first setup keeps every word ═══════════════════════════ */

/** A station whose person named the overseer and closed StarNet before the first question: it opens on that question. */
const unfinished = lived({ patch(doc) { doc.agent.onboarded = false; doc.agent.purpose = null; Object.assign(doc.agent.docs, { purpose: '', context: '' }); } });
const ASKS = `document.querySelector('.fnv-dialogue.show')?.checkVisibility()`;

// what the scripted model says when the overseer thinks about the answers (the shapes frontend/app/wakemind.js asks for)
const NEXT = 'who reads the update you send?', MISSION = 'Help me turn my week into a client update I can edit, and never send it for me.';
const firstMeeting = (ask) => /THE TUESDAY/.test(ask.last) ? { say: `ACK: fridays should not vanish into a status update.\nASK: ${NEXT}\nHINT: A person or group is enough.` }
  : /THE READ/.test(ask.last) ? { say: `READ: I can turn your notes into an update you only need to edit.\nPURPOSE: ${MISSION}` } : null;

/** The question panel as it is on the screen. */
const question = (me) => me.js(`(() => {
  const d = document.querySelector('.fnv-dialogue.show'), seen = e => !!e && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length > 0, t = e => (e?.innerText || '').replace(/\\s+/g, ' ').trim();
  if (!seen(d)) return { open: false, text: '', line: '', box: null, send: '', options: [], more: false, busy: false };
  const box = [...d.querySelectorAll('.fnv-custom-in')].find(seen);
  return { open: true, text: t(d), line: t(d.querySelector('.fnv-line')), box: box ? box.value : null, send: t([...d.querySelectorAll('.fnv-custom-send')].find(seen)),
    options: [...d.querySelectorAll('.fnv-opt,.fnv-guide')].filter(seen).map(t), more: seen(d.querySelector('.fnv-more.show')), busy: !!t(d.querySelector('.fnv-thinking')) };
})()`);
/** Answer the questions as they come until done(what is on the screen). answers: [words in the question or on its buttons, what to do]. */
async function talkThrough(me, answers, done, ms = 30000) {
  let p = null;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(60)) {
    p = await question(me);
    if (done(p)) return p;
    if (!p.open || p.busy) continue;
    if (p.more) await me.click('.fnv-more', null, { ms: 1500 }).catch(() => {});
    else if (p.box === null && !p.options.length) { const s = await me.spot('.fnv-line'); if (s && s.on) await me.mouse(s.x, s.y); }   // still typing: a click shows the whole line
    else {
      const answer = answers.find(([words]) => words.test([p.line, p.send, ...p.options].join(' ')));
      if (!answer) throw new CannotDo('setup asks something this check has no answer for: ' + J(p.text.slice(0, 200)));
      await answer[1](p);
    }
  }
  throw new CannotDo('setup did not get any further than: ' + J(p && p.text.slice(0, 200)));
}
const pick = (me, words) => () => me.click('.fnv-dialogue .fnv-opt', words);
/** Type an answer, unless setup still has it in the box. typed collects what had to be typed. */
const reply = (me, words, typed = []) => async (p) => {
  if (p.box !== words) { typed.push(words); await me.fill('.fnv-custom-in', words); }
  await me.click('.fnv-custom-send');
};
/** What the overseer's dossier says about its person: its files in CREW, and the beliefs behind ABOUT YOU. */
async function dossier(me) {
  if (!(await me.sees('.term button', 'CONFIG', { exact: true }))) await me.click('#bb-crew');
  const brief = await me.untilThat(async () => /PURPOSE/.test(await me.read('#terms')) && me.read('#terms'), 4000);
  if (!brief) throw new CannotDo('the dossier did not open');
  await me.click('.term button', 'CONFIG', { exact: true });
  if (!(await me.sees('#cf-grp-knows .cf-doc,#cf-grp-knows pre'))) await me.click('#cf-grp-knows summary');
  if (!(await me.until(`/context\\.md/.test(document.querySelector('#cf-grp-knows')?.innerText || '')`, 3000))) throw new CannotDo('the dossier shows no context.md');
  return [brief, await me.read('#cf-grp-knows'), await me.js(`DossierStore.dims().flatMap(d => DossierStore.beliefs(d.key || d) || []).map(b => b.text).join('\\n')`)].join('\n').replace(/\s+/g, ' ');
}

async function habitFirstSetup(me) {
  const FRIDAYS = 'I lose every Friday writing client updates, and Dana still calls to ask', READERS = 'Twelve small business owners who hate jargon';
  const EDITED = 'Help me write my Friday client update, and never send it for me';
  const typed = [], pace = [/short conversation/i, pick(me, 'A short conversation')];
  const fridays = [/what made you want/, reply(me, FRIDAYS, typed)], readers = [/who reads the update/, reply(me, READERS, typed)], away = [/while you’re away/, pick(me, 'Line up suggestions')];
  let failing = false, tries = 0;
  await me.boot({ seed: unfinished });
  // the model's service is down, then it refuses for good
  me.model.script((ask) => !/YOUR FIRST MEETING/.test(ask.last) ? null : !failing ? firstMeeting(ask)
    : ++tries < 3 ? FAULTS.busy : FAULTS.credits);
  await me.open({ ready: ASKS });

  const TELLS = 'When the model fails during first setup, StarNet tells you so';
  const HOLDS = 'Your answer is still there when the model fails, and setup goes on from that question';
  const CLOSED = 'What you said in setup is still there after you close StarNet in the middle and open it again';
  await me.part([['B4', TELLS], ['B4', HOLDS], ['B4', CLOSED]], async () => {
    failing = true;
    await talkThrough(me, [pace, fridays], p => p.busy);
    const heard = new Set();
    const back = await me.untilThat(async () => { const p = await question(me); heard.add(p.text.split(FRIDAYS).join('')); return !p.busy && (p.box !== null || p.options.length) && p; }, 15000);
    if (!back) throw new CannotDo('setup was still thinking 15 seconds after the model had failed');
    const told = [...heard].find(t => /again|answer(ed)? (came|yet)|no (reply|answer)|not answer|fail|error|trouble|refused|credits|unavailable|couldn.t|could not|went wrong/i.test(t));
    await me.check('B4', TELLS, !!told, told ? 'it says ' + J(told.slice(0, 160)) : 'the model failed ' + tries + ' times. It said "thinking", then asked ' + J(back.line));
    failing = false;
    const there = back.box === FRIDAYS || back.text.includes(FRIDAYS);
    let on = null;
    if (there) on = await talkThrough(me, [[/again|retry/i, () => me.click('.fnv-dialogue button', 'again')]], p => /who reads the update/.test(p.line) && p.box !== null, 12000).catch(() => null);
    await me.check('B4', HOLDS, !!on, !there ? `it asks ${J(back.line)} and the answer is not on the screen any more` : on ? 'the answer stayed, and the next question came' : 'the answer stayed, but setup did not go on');
    typed.length = 0;
    await me.reopen({ ready: ASKS });
    await talkThrough(me, [pace, fridays], p => /who reads the update/.test(p.line) && p.box !== null);
    await me.check('B4', CLOSED, !typed.length, typed.length ? 'it asked again, with an empty box' : 'the first answer did not have to be given again');
  });

  const GOAL = 'Holding Enter does not accept a goal you have not read';
  await me.part([['B6', GOAL]], async () => {
    const goal = /should i plan quests for this goal/, edit = [/let me edit it/i, pick(me, 'Let me edit it')], save = [/save mission/i, reply(me, EDITED)];
    await talkThrough(me, [pace, fridays, readers, save, edit, away], p => p.more && /AUTONOMY|you can retune/i.test(p.line));
    // Enter goes down here and stays down. It may answer what is on the screen now, never a question that comes after.
    const goalNow = () => me.js(`(g => g?.source === 'goal' ? g.at + ' ' + g.text : '')(QuestRefreshStore.status()?.northStar)`), was = await goalNow();
    const taken = async () => { const now = await goalNow(); return now === was ? '' : now.replace(/^\d+ /, ''); };
    let p = null, since = 0, goalSet = '';
    const asked = () => goal.test(p.line) && p.box !== null;
    for (let i = 0; i < 3 && !since && !goalSet; i++) {
      await me.press('Enter', { held: 9000, until: async () => { p = await question(me); since = asked() ? since || Date.now() : 0; goalSet = await taken(); return goalSet || (since && Date.now() - since > 900); } });
    }
    if (!since && !goalSet) throw new CannotDo('setup never asked about the goal: ' + J(p.text.slice(0, 160)));
    await sleep(500);
    goalSet = goalSet || await taken(); p = await question(me);
    await me.check('B6', GOAL, !goalSet && asked(), goalSet ? `with Enter held down, ${J(goalSet)} was taken as the goal and setup went on to ${J(p.line)}` : 'the goal is on the screen and waits for a fresh press');
  });

  const KEPT = 'When you change the mission setup suggests, your answers are still in your dossier word for word';
  const finish = async (station) => {
    let over = false;
    await talkThrough(me, [[/should i plan quests/, pick(me, 'Not now')], [/let me edit it/i, pick(me, 'Let me edit it')], [/save mission/i, reply(me, EDITED)], away, [/which station/, pick(me, station)],
      [/explore on my own/i, async () => { await me.click('.fnv-dialogue .fnv-opt', 'explore on my own'); over = true; }], pace, fridays, readers], p => over && !p.open, 40000);
  };
  await me.part([['B3', KEPT]], async () => {
    await finish('Creative Studio');
    const says = await dossier(me), gone = [FRIDAYS, READERS].filter(a => !says.includes(a));
    if (!says.includes(EDITED)) throw new CannotDo('the edited mission is not in the dossier: ' + J(says.slice(0, 200)));
    await me.check('B3', KEPT, !gone.length, gone.length ? `the mission is there. Not there: ${gone.map(J).join(' and ')}` : 'the mission and both answers are there');
  });

  const CLEAN = 'Right after setup, UNDO in Build does not offer to take your new station away';
  const MINE = 'UNDO in Build takes back what you changed yourself';
  await me.part([['E8', CLEAN], ['E8', MINE]], async () => {
    if (await me.sees('.term button', 'Close CREW')) await me.click('.term button', 'Close CREW');
    await openBuild(me);
    const undo = () => me.js(`(() => { const b = document.querySelector('#refit-undo'); return b && b.checkVisibility() ? (b.disabled ? 'off' : 'on') : 'gone'; })()`), things = () => me.js(`App.station().props().length`);
    const before = await undo(), all = await things();
    if (before === 'gone') throw new CannotDo('Build shows no UNDO');
    await me.check('E8', CLEAN, before === 'off', 'UNDO is ' + before + ` before anything was changed (${all} things on the floor)`);
    await clickFloor(me, 'easel');
    await me.press('Delete');
    if (!(await me.untilThat(async () => (await things()) === all - 1, 3000))) throw new CannotDo('the easel could not be removed');
    await me.click('#refit-undo');
    const now = await me.untilThat(async () => (await things()) === all, 3000);
    await me.check('E8', MINE, !!now, now ? 'the easel is back' : `there were ${all} things, now ${await things()}`);
  });

  const VAGUE = 'I want to be more productive';
  const OWN = 'In quick setup, the goal you type is kept in your own words';
  await me.part([['B5', OWN]], async () => {
    await me.anew({ seed: unfinished });
    me.model.script(firstMeeting);
    await me.open({ ready: ASKS });
    await talkThrough(me, [[/quick setup/i, pick(me, 'Quick setup')], [/what made you want/, reply(me, VAGUE)], away], p => /which station/.test(p.line) && p.options.length > 1);
    await finish('Start with one room');
    const says = await dossier(me);
    await me.check('B5', OWN, says.includes(VAGUE), says.includes(VAGUE) ? 'the dossier says ' + J(VAGUE) : 'the dossier says ' + J((says.match(/PURPOSE (.{0,90})/) || [, says.slice(0, 90)])[1]) + ' instead');
  });

  const LATER = 'What you say in a later talk is in your dossier word for word, also when you keep your setup';
  const CLAIM = 'StarNet says your answers are in your dossier only when they are';
  await me.part([['C2', LATER], ['C2', CLAIM]], async () => {
    const PLUMBER = 'I chase late invoices for a small plumbing firm', OWES = 'Three customers owe over ninety days';
    await me.reopen();
    if (!(await me.until(`/work profile/.test(document.querySelector('#chat-log')?.innerText || '')`, 15000))) throw new CannotDo('StarNet never offered the later talk');
    await me.click('#chat-panel button', 'do it now');
    await talkThrough(me, [pace, [/what made you want/, reply(me, PLUMBER)], [/who reads the update/, reply(me, OWES)]], p => p.options.some(o => /keep my current setup/i.test(o)));
    await pick(me, 'Keep my current setup')();
    const claim = await me.until(`(() => { const t = document.getElementById('toast-stack')?.innerText || ''; return /answers/i.test(t) && /dossier/i.test(t) && t.replace(/\\s+/g, ' ').trim(); })()`, 3500);
    const says = await dossier(me), gone = [PLUMBER, OWES].filter(a => !says.includes(a));
    await me.check('C2', LATER, !gone.length, gone.length ? `not there: ${gone.map(J).join(' and ')}` : 'both answers are there');
    await me.check('C2', CLAIM, !claim || !gone.length, claim ? `it said ${J(claim)}, and ${gone.length ? 'neither answer is there' : 'they are'}` : 'it made no such claim');
  });
}

/* ═══════════════════════════ H6: when something goes wrong, there is a way on ═══════════════════════════ */

/** What the chat shows below something the person said (its last time). */
const below = (words) => `(document.getElementById('chat-log').innerText.split(${J(words)}).slice(1).pop() || '')`;
/** Say something that goes wrong, wait until the chat gives up on it, and read what it says. */
async function sayInVain(me, words) {
  await me.say(words, { answer: null });
  if (!(await me.until(`document.getElementById('chat-stop').hidden && /⚠/.test(${below(words)})`, 20000))) throw new CannotDo('"' + words + '" never failed');
  await sleep(400);
  return (await me.js(below(words))).split('\n').find(line => line.includes('⚠')).trim();
}

async function habitFailures(me) {
  const RESULT = 'Three sales, two refunds, one late invoice.';
  await me.boot({ seed: twoRooms });
  await me.open();
  /** The next requests for these words go wrong this way; everything else is answered. */
  const goesWrong = (kind, words, times = Infinity) => me.model.script((ask) => ask.last.includes(words) && times-- > 0 ? FAULTS[kind] : null);
  const answered = (words, ms) => me.until(`${below(words)}.includes(${J(ANSWER)})`, ms);

  const COUNT = 'Count the open invoices', MONTH = 'Sum up the month', OFFER = 'Draft the harbor offer', PRICES = 'Write the price list', ARCHIVE = 'Tidy the whole archive';

  const BROKEN = 'One broken reply from the model does not end the job';
  await me.part([['D7', BROKEN]], async () => {
    goesWrong('broken', COUNT, 1);
    await me.say(COUNT, { answer: null });
    await me.until(`document.getElementById('chat-stop').hidden && /⚠/.test(${below(COUNT)}) || ${below(COUNT)}.includes(${J(ANSWER)})`, 15000);
    const done = await me.js(`${below(COUNT)}.includes(${J(ANSWER)})`);
    if (!me.model.asked.some(a => a.last.includes(COUNT))) throw new CannotDo('the message never reached the model');
    await me.check('D7', BROKEN, done, done ? 'the job was finished' : 'the chat says ' + J((await me.js(below(COUNT))).split('\n').filter(l => l.includes('⚠')).join(' ').slice(0, 160)));
  });

  const DROPPED = 'When the connection drops in the middle of an answer, the answer still arrives';
  await me.part([['', DROPPED]], async () => {
    goesWrong('cut', OFFER, 1);
    await me.say(OFFER, { answer: null });
    const came = await answered(OFFER, 20000);
    await me.check('', DROPPED, !!came, came ? 'the station asked again by itself' : 'the chat shows ' + J((await me.js(below(OFFER))).slice(0, 160)));
  });

  const AGAIN = 'When the model refuses, the chat says so and TRY AGAIN asks it once more';
  await me.part([['', AGAIN]], async () => {
    goesWrong('error', MONTH);
    const says = await sayInVain(me, MONTH);
    me.model.script(null);
    await me.click('#chat-log button', 'try again');
    const came = await answered(MONTH, 15000);
    await me.check('', AGAIN, !!came, J(says) + (came ? ', and the second time the answer came' : ', and no answer came after TRY AGAIN'));
  });

  // the last message of NOVA's chat is the one that ran out of credit, the last one of RHEA's chat the one that was too long
  const CREDIT = 'When you run out of credit, the chat says so and its button opens AI & MODELS';
  const LONG = 'When a chat gets too long, the message has a button that starts a new one';
  const models = `[...document.querySelectorAll('.term')].some(t => t.checkVisibility() && /AI PROVIDER/.test(t.innerText))`;
  const newChat = async () => { for (const words of ['new chat', 'fresh chat']) if (await me.sees('#chat-log button', words, { last: true })) return words; return null; };
  await me.part([['D10', CREDIT]], async () => {
    goesWrong('credits', PRICES);
    const says = await sayInVain(me, PRICES), there = await me.sees('#chat-log button', 'open ai & models');
    if (there) await me.click('#chat-log button', 'open ai & models');
    const opened = there && await me.until(models, 4000);
    await me.check('D10', CREDIT, /credit/i.test(says) && !!opened, J(says) + (opened ? ', and its button opens AI & MODELS' : there ? ', and its button opens nothing' : ', without a button'));
    if (opened) await me.click('.term button', 'Close SYSTEM');
  });
  await me.part([['D10', LONG]], async () => {
    await me.openChat('Bakery menu', 'RHEA');
    goesWrong('long', ARCHIVE);
    const says = await sayInVain(me, ARCHIVE), button = await newChat(), was = (await me.chatOpen()).id;
    me.model.script(null);
    let on = false;
    if (button) {
      await me.click('#chat-log button', button, { last: true });
      on = !!(await me.until(`Workstreams.activeId() !== ${J(was)}`, 5000)) && !!(await me.say('Tidy the first half').then(() => true, () => false));
    }
    await me.check('D10', LONG, on, J(says) + (on ? ', and its button opened a new chat that answers' : button ? ', but its button leads to no working chat' : ', without a button that does it'));
  });

  const PAGE = 'The buttons on the page of a finished job do what they say';
  await me.part([['D3', PAGE]], async () => {
    me.model.script((ask) => /You tune AI work lines/.test(ask.system)
      ? { say: J({ diagnosis: 'It never compares.', fixes: [{ step: (ask.last.match(/step id "([^"]+)"/) || [])[1], does: 'Draft the weekly brief and compare it with last week.', why: 'So the change is visible.' }] }) } : { say: RESULT });
    await openInbox(me, BRIEF);
    await me.fill('#ws-run-input', 'The numbers for April');
    await me.click('.ws-strip [data-strip="start-run"]');
    if (!(await me.untilThat(async () => (await tiles(me)).filter(t => t.includes('✓')).length === 2, 20000))) throw new CannotDo('the workflow did not finish');
    await me.click('.ws-strip [data-strip="options"]');
    await me.click('.ws-strip [data-strip="details"]');
    if (!(await me.until(`(document.querySelector('.wfw-result')?.innerText || '').includes(${J(RESULT)})`, 5000))) throw new CannotDo('the page of the job did not open');
    const works = [], dead = [];
    const shows = (label, where = '.term') => `[...document.querySelectorAll(${J(where + ' button')})].some(b => b.checkVisibility() && b.innerText.toLowerCase().includes(${J(label)}))`;
    /** Press a button when it is there, and see whether what it promises happens. */
    const press = async (label, done, { where = '.wfw-result', what = label.toUpperCase() } = {}) => {
      if (!(await me.js(shows(label, where)))) return false;   // a button that is not there promises nothing
      const heard = (await me.read('#toast-stack')).split('\n');
      await me.click(where + ' button', label);
      if (await me.until(done, 3000)) { works.push(what); return true; }
      const said = (await me.read('#toast-stack')).split('\n').filter(l => l.length > 12 && !heard.includes(l)).pop();
      dead.push(what + (said ? ' says ' + J(said) : ' leads nowhere')); return false;
    };
    await press('keep this style', shows('style kept'));
    if (await press('needs changes', `document.activeElement?.id === 'wfw-fix-in'`)) {
      await me.type('It does not compare with last week');
      if (await press('suggest changes', shows('use this'))) await press('use this', shows('put it back'));
    }
    const step = '.term [data-step$="_d1"]';
    if (await me.js(`!!document.querySelector(${J(step)})?.checkVisibility()`)) {
      await me.click(step);
      await me.until(`document.querySelector('.wfw-stepbox')`, 3000);
      await press('nova', `/NOVA/.test(document.querySelector(${J(step)})?.innerText || '')`, { where: '.wfw-stepbox', what: 'giving step 2 to NOVA' });
    }
    await press('edit workflow', `[...document.querySelectorAll('textarea')].some(t => t.checkVisibility() && /weekly brief|Check the brief/.test(t.value))`, { where: '.term' });
    if (!works.length && !dead.length) throw new CannotDo('the page of the job has none of its buttons');
    await me.check('D3', PAGE, !dead.length, dead.length ? dead.join(' · ') : 'tried ' + works.join(', '));
  });

  const STILL = 'The button that helps after a failed reply is still there when you reopen StarNet';
  const WORDS = 'What you typed is still in the chat after a reply failed and after you reopen StarNet';
  await me.part([['D10', STILL], ['', WORDS]], async () => {
    await me.reopen();
    const lost = [];
    /** Open a chat, give StarNet time to read it back, and note which of these words are not in it once. */
    const comeBack = async (title, agent, words) => {
      const once = (w) => `document.getElementById('chat-log').innerText.split(${J(w)}).length === 2`;
      await me.openChat(title, agent);
      await me.until(words.map(once).join(' && '), 10000);
      for (const w of words) if (!(await me.js(once(w)))) lost.push(w);
      await sleep(300);
    };
    await comeBack('General', 'NOVA', [COUNT, OFFER, MONTH, PRICES]);
    const nova = await me.read('#chat-log'), credit = await me.sees('#chat-log button', 'open ai & models');
    await comeBack('Bakery menu', 'RHEA', [ARCHIVE]);
    const rhea = await me.read('#chat-log'), fresh = await newChat();
    if (!/credit/.test(nova) || !/too long/.test(rhea)) throw new CannotDo('the failed replies are not in their chats any more');
    await me.check('D10', STILL, credit && !!fresh, `out of credit: ${credit ? 'the button is there' : 'no button'} · too long: ${fresh ? 'the button is there' : 'no button'}`);
    await me.check('', WORDS, !lost.length, lost.length ? 'not there once: ' + lost.join(', ') : 'all five are there, once each');
  });
}

/* ═══════════════════════════ H7: an outside agent, and a restart in the middle of its job ═══════════════════════════ */

async function habitOutsideAgent(me) {
  // outside-agent.cjs stands in for the program: it runs nothing, and writes down what it was asked and what it would have run
  const LOG = join(me.home, 'outside-agent.log'), FINISH = LOG + '.finish';
  const log = () => { try { return readFileSync(LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line)); } catch (_) { return []; } };
  const ran = () => log().filter(l => l.ran).map(l => l.ran);
  const asked = (words) => log().filter(l => (l.asked || '').toLowerCase().includes(words)).length;
  const PUSH = 'git push origin main', LETTER = 'node send-newsletter.js', CHARGE = 'node charge-invoice.js';
  me.phone = await startPhone();

  await me.boot({
    seed: lived({ crew: [{ ...RHEA, provider: 'antigravity', model: 'gemini-4-neon-high' }], chats: [
      { id: 'ws_general', title: 'General', history: talk('Morning. Anything waiting?', 'Nothing is waiting.') },
      { id: 'ws_site', title: 'Site launch', agent: 'rhea', history: talk('Is the new site ready?', 'It is ready to go out.') },
      { id: 'ws_invoice', title: 'Harbor invoice', agent: 'rhea', history: talk('Is the invoice ready?', 'It is ready.') }] }),
    env: { STARNET_AGY_BIN: fileURLToPath(new URL('./outside-agent.cjs', import.meta.url)), OUTSIDE_AGENT_LOG: LOG, SKYNET_TELEGRAM_API_BASE: me.phone.base }
  });
  await me.open();

  const TWICE = 'A job that was cut off is not done again when you open StarNet';
  const DONE = 'The chat says which commands a cut-off job had already run';
  const KNOWS = 'After you reopen StarNet, an outside agent still knows what you told it in the chat';
  await me.part([['A1', TWICE], ['A1', DONE], ['B13', KNOWS]], async () => {
    rmSync(FINISH, { force: true });
    const before = ran().length;
    await me.openChat('Harbor invoice', 'RHEA');
    await me.say('Keep this in mind: the code is ANCHOR', { answer: 'Understood.' });
    await me.openChat('Site launch', 'RHEA');
    await me.say('Push the site please', { answer: null });
    if (!(await me.untilThat(() => ran().length === before + 2, 15000))) throw new CannotDo('the outside agent never started on the job');
    await sleep(500);
    await me.reopen();
    await me.openChat('Site launch', 'RHEA');
    await me.untilThat(() => ran().length >= before + 4, 10000);   // StarNet used to start it again a few seconds after the chat was open
    const again = ran().slice(before + 2);
    await me.check('A1', TWICE, !again.length, again.length ? `with nobody typing, ${again.join(' and ')} ran a second time` : `${PUSH} and ${LETTER} ran once`);
    const says = (await me.read('#chat-log')).split('\n').find(line => line.includes(PUSH) && line.includes(LETTER)), crew = (await me.read('#crew .crew-row[data-agent-id="rhea"]')).replace(/\s+/g, ' ');
    await me.check('A1', DONE, !!says && !/WORKING/.test(crew), `the chat says ${J(says || (await me.js(below('Push the site please'))).replace(/\s+/g, ' ').slice(0, 160))}, and the crew list ${J(crew)}`);

    writeFileSync(FINISH, '');   // whatever still works on it may end now
    if (!(await me.until(`document.getElementById('chat-stop').hidden`, 8000))) throw new CannotDo('the agent never became free');
    await me.openChat('Harbor invoice', 'RHEA');
    await me.say('What is the code?', { answer: null });
    const answer = await me.until(`(${below('What is the code?')}.match(/The code is \\w+|You have not told me a code/) || [])[0]`, 15000);
    if (!answer) throw new CannotDo('the outside agent never answered');
    await me.check('B13', KNOWS, /ANCHOR/.test(answer), 'it was told “the code is ANCHOR”. Asked for the code after reopening, it says ' + J(answer));
  });

  const ACTED = 'When an outside agent fails after it did something, the chat says what it had already done';
  await me.part([['D1', ACTED]], async () => {
    await me.openChat('Harbor invoice', 'RHEA');
    const before = ran().length, says = await sayInVain(me, 'Charge the invoice please');
    const times = ran().slice(before).filter(line => line === CHARGE).length;
    if (!times) throw new CannotDo('the outside agent did nothing before it failed');
    await me.check('D1', ACTED, says.includes(CHARGE) && times === 1, `it had run ${CHARGE}${times > 1 ? ' ' + times + ' times, StarNet tried again by itself' : ''}. The chat says ${J(says)}`);
  });

  const FOLLOW = 'What you add from a chat app while an outside agent is working reaches it, once';
  await me.part([['B12', FOLLOW]], async () => {
    rmSync(FINISH, { force: true });
    await me.click('#bb-connect');
    await me.click('.fam-tabs button', 'CHANNELS');
    await me.click('.ch-sum-row', 'TELEGRAM');
    await me.fill('#tg-token', '333:SCRIPTED');
    me.typesIntoPrompt = (m) => me.deskCode(m);
    await me.click('#tg-connect');
    const pair = await me.untilThat(async () => ((await me.read('#tg-owner .ch-pair-code')).match(/\/pair \S+/) || [])[0]);
    if (!pair) throw new CannotDo('StarNet shows no pairing code: ' + J(await me.read('#tg-owner')));
    const told = me.phone.told;
    const text = async (words, answer) => {
      const from = told.length;
      me.note(`sent "${words}" from the phone`);
      me.phone.type(words);
      if (answer && !(await me.untilThat(() => told.slice(from).some(t => answer.test(t)), 10000))) throw new CannotDo(`the phone was not answered on "${words}": ` + J(told.slice(from)));
    };
    await text(pair, /paired/i);
    await text('/talk RHEA', /RHEA/);
    const before = ran().length;
    await text('Please push the site');
    if (!(await me.untilThat(() => ran().length === before + 2, 15000))) throw new CannotDo('the outside agent never started on the job');
    const from = told.length;
    await text('Also update the footer');
    const said = await me.untilThat(() => told.slice(from).join(' '), 4000);
    writeFileSync(FINISH, '');
    await me.untilThat(() => asked('update the footer'), 8000);
    await sleep(1000);   // a second time would come right behind the first
    const times = asked('update the footer');
    await me.check('B12', FOLLOW, times === 1, `the phone was told ${J(said || 'nothing')}, and the agent got it ${times === 1 ? 'once' : times ? times + ' times' : 'never'}`);
  });
}

/* ═══════════════════════════ H8: a crew list somebody has been using ═══════════════════════════ */

/* 0.17.0 was installed with a crew list whose chats had no options and whose agents never closed. Every check was green: each made-up
   crew had nothing new and nothing failed, so its closed agents were empty. This one is used: new, failed and old chats everywhere. */
async function habitCrewList(me) {
  const OLD = Array.from({ length: 9 }, (_, i) => ({ id: 'ws_old' + i, title: 'Older job ' + (i + 1), history: talk('Job ' + (i + 1), 'Done.') }));
  await me.boot({ seed: lived({ crew: [RHEA], chats: [
    { id: 'ws_general', title: 'General', history: talk('Morning.', 'Good morning.') },
    { id: 'ws_new1', title: 'Harbor report', history: talk('Write the harbor report.', 'The report is written.') },
    { id: 'ws_bad1', title: 'Ferry times', history: talk('Look up the ferry times.', 'I could not reach the page.') }, ...OLD,
    { id: 'ws_new2', title: 'Lunch menu', agent: 'rhea', history: talk('Tidy the lunch menu.', 'It is tidy.') },
    { id: 'ws_bad2', title: 'Price list', agent: 'rhea', history: talk('Check the prices.', 'I could not finish.') },
    { id: 'ws_new3', title: 'Opening hours', agent: 'rhea', history: talk('Write the hours.', 'They are written.') },
    { id: 'ws_read', title: 'Window sign', agent: 'rhea', history: talk('Draft a sign.', 'Here is the sign.') }
  ], patch: doc => { for (const w of doc.workstreams) {
    if (/^ws_(new|bad)/.test(w.id)) { w.lastActiveAt = Date.now() - 6e5; w.lastReadAt = Date.now() - 6e6; }
    if (/^ws_bad/.test(w.id)) { w.lastRunOk = false; w.lastRunReason = 'error'; }
    if (w.id === 'ws_bad2') w.pinned = true;
  } } }) });
  await me.open();
  const head = agent => me.click('#crew .crew-row .crew-nm', agent);
  // a chat is known by its name on the screen, as a person knows it: the rows that had no options carried no id either
  const ROWS = `[...document.querySelectorAll('#cf-stack .ws-row')].filter(r => r.checkVisibility() && Workstreams.list().some(w => Workstreams.titleOf(w) === r.querySelector('.ws-title')?.textContent))`;
  const under = agent => me.js(`(() => { const t = document.querySelector('.cf-drawer[data-owner="${agent}"]'); return t && t.checkVisibility() ? [...t.querySelectorAll('.ws-row')].filter(r => r.checkVisibility()).map(r => r.querySelector('.ws-title')?.textContent || '') : []; })()`);
  const MENU = '.ws-menu:not(#cf-tools)', menu = () => me.js(`[...document.querySelectorAll('${MENU} .ws-menu-item')].map(b => b.textContent.trim())`);
  const WANT = ['Rename', 'Pin to top', 'Export .md', 'Export .json', 'Archive', 'Delete'];

  const PINNED = 'A pinned chat is in sight under a folded agent, also when its run failed';
  await me.part([['S2', PINNED]], async () => {
    const held = await me.untilThat(async () => { const u = await under('rhea'); return u.length && u; }, 6000) || [];
    await me.check('S2', PINNED, J(held) === '["Price list"]', 'under RHEA, not opened yet: ' + J(held));
    await me.unfold('RHEA'); await me.rightClick('#cf-stack .ws-row', 'Price list'); await me.click(MENU + ' .ws-menu-item', 'Unpin');
    if (!(await me.until("!Workstreams.get('ws_bad2').pinned", 3000))) throw new CannotDo('Unpin was pressed and the chat is still pinned');
  });

  const REST = 'A closed agent shows none of its chats, however many are new or failed';
  const LAMP = 'What a closed agent keeps to itself still shows as one lamp on it';
  const SHUT = 'An agent you closed stays closed when StarNet is opened again';
  await me.part([['S2', REST], ['S2', LAMP], ['S2', SHUT]], async () => {
    await me.unfold('RHEA');
    if (!(await me.untilThat(async () => (await under('rhea')).length >= 3, 3000))) throw new CannotDo('RHEA’s chats never came up');
    await head('RHEA');
    const left = await me.untilThat(async () => (await under('rhea')).length === 0 && 'none', 3000) || await under('rhea');
    await me.check('S2', REST, left === 'none', 'under RHEA: ' + J(left));
    const lamp = await me.js(`(() => { const r = document.querySelector('#crew .crew-row[data-agent-id="rhea"]'); return [r.querySelector('.cf-count').dataset.lamp || '', r.getAttribute('aria-description') || '']; })()`);
    await me.check('S2', LAMP, lamp[0] === 'failed' && /1 failed, 2 new/.test(lamp[1]), 'the lamp is ' + J(lamp[0]) + ', spoken ' + J(lamp[1]));
    await sleep(900); await me.reopen(); await sleep(1500);
    const after = await under('rhea');
    await me.check('S2', SHUT, !after.length && await me.sees('#crew .crew-row .crew-nm', 'RHEA'), 'under RHEA: ' + J(after));
  });

  const KEY = 'Every chat in the crew list shows its options when the pointer rests on it';
  const SAME = 'The right mouse button opens the same options on every chat';
  const HANDS = 'The keyboard opens them too';
  await me.part([['S1', KEY], ['S1', SAME], ['S1', HANDS]], async () => {
    const without = [], other = [], looked = [];
    let n = 0;
    // RHEA is closed: whatever chat a closed agent still shows has its options too. Then with both agents open.
    for (const both of [false, true]) {
    if (both) await me.unfold('RHEA');
    await me.unfold('NOVA'); await sleep(500);
    n = await me.js(ROWS + '.length');
    if (n < (both ? 6 : 3)) throw new CannotDo('only ' + n + ' chats are on the screen');
    for (let i = 0; i < n; i++) {
      const mark = () => me.js(`(() => { const all = ${ROWS}, r = all[${i}]; for (const x of all) x.removeAttribute('data-h8'); r?.setAttribute('data-h8', ''); return r?.querySelector('.ws-title')?.textContent; })()`);
      const name = await mark();
      if (!name) continue;
      looked.push((both ? '' : 'closed: ') + name);
      const marked = () => me.js("!!document.querySelector('[data-h8]')");
      const shows = async () => { await me.hover('[data-h8]'); return me.js(`(() => { const k = document.querySelector('[data-h8] .ws-kebab'); return !!k && k.checkVisibility({ opacityProperty: true, visibilityProperty: true }); })()`); };
      let has1 = await shows();
      if (!has1 && !(await marked())) { await mark(); has1 = await shows(); }   // the list was drawn again meanwhile and took our mark along: pointed at once more
      if (!has1) { without.push(name); other.push(name + ' nothing'); continue; }
      if (!(await marked())) await mark();
      await me.rightClick('[data-h8]');
      // General is the station's own chat: it is never archived or deleted
      const has = await menu(); if (J(has) !== J(name === 'General' ? WANT.slice(0, 4) : WANT)) other.push(name + ' ' + J(has));
      await me.press('Escape'); await me.until(`!document.querySelector('${MENU}')`, 1500);
    } }
    await me.check('S1', KEY, !without.length, without.length ? 'no options on ' + J(without) : looked.length + ' looked at, all have them: ' + looked.join(', '));
    await me.check('S1', SAME, !other.length, other.length ? J(other) : n + ' chats, the same entries');
    await me.js(`${ROWS}.find(r => r.querySelector('.ws-title').textContent === 'Lunch menu').focus()`);
    await me.press('F10', { shift: true });
    const typed = await menu();
    await me.check('S1', HANDS, typed.length === WANT.length, J(typed)); await me.press('Escape');
  });

  const NAMED = 'A chat is renamed where it stands';
  const STAYS = 'After a new name is typed the keyboard stands on that chat';
  const ASKS = 'Delete asks once more before a chat is gone';
  const GONE = 'Deleting a chat takes that chat and no other';
  await me.part([['S1', NAMED], ['S4', STAYS], ['S1', ASKS], ['S1', GONE]], async () => {
    await me.openChat('Harbor report', 'NOVA');   // so RHEA's chats are the short rows beside the open ones
    await me.unfold('RHEA'); await me.openChat('Harbor report', 'NOVA');
    const row = (title) => ['#cf-stack .ws-row', title];
    await me.rightClick(...row('Opening hours')); await me.click(MENU + ' .ws-menu-item', 'Rename');
    await me.press('a', { ctrl: true }); await me.type('Door hours'); await me.press('Enter');
    const named = await me.until(`Workstreams.titleOf(Workstreams.get('ws_new3')) === 'Door hours'`, 3000);
    await me.check('S1', NAMED, !!named && await me.sees(...row('Door hours')), 'the chat is called ' + J(await me.js(`Workstreams.titleOf(Workstreams.get('ws_new3'))`)));
    const on = () => me.js(`document.activeElement.closest('[data-session],.ws-row')?.querySelector('.ws-title')?.textContent || document.activeElement.tagName`);
    await me.check('S4', STAYS, !!await me.untilThat(async () => (await on()) === 'Door hours', 2000), 'the keyboard stands on ' + J(await on()));
    const all = await me.js('Workstreams.list().length');
    await me.rightClick(...row('Door hours')); await me.click(MENU + ' .ws-menu-item', 'Delete');
    const still = await me.js(`!!Workstreams.get('ws_new3')`);
    await me.check('S1', ASKS, still && /confirm/i.test(J(await menu())), still ? 'the menu asks: ' + J((await menu()).pop()) : 'the chat was gone at the first press');
    await me.click(MENU + ' .ws-menu-item', 'Confirm delete');
    await me.until(`!Workstreams.get('ws_new3')`, 3000);
    const now = await me.js(`[!!Workstreams.get('ws_new3'), Workstreams.list().length]`);
    await me.check('S1', GONE, !now[0] && now[1] === all - 1, `${all} chats before, ${now[1]} after`);
  });

  const BACK = 'Escape ends the naming of a chat in the wide crew list, and the list stays wide';
  await me.part([['S1', BACK]], async () => {
    await me.js("[...document.querySelectorAll('button')].find(b => /session overview/i.test(b.getAttribute('aria-label') || b.title || b.textContent)).focus()"); await me.press('Enter');
    // the first card a person can really point at
    const card = () => me.js("(() => { if (!document.querySelector('#left.cf-wide')) return ''; const t = [...document.querySelectorAll('#cf-stack button.ws-row[data-session]')].find(x => { const r = x.getBoundingClientRect(); return x.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }); t?.setAttribute('data-h8t', ''); return t?.querySelector('.ws-title')?.textContent; })()");
    const name = await me.untilThat(card, 8000);
    if (!name) throw new CannotDo('the crew list never went wide');
    await sleep(600); await me.rightClick('[data-h8t]'); await me.click(MENU + ' .ws-menu-item', 'Rename');
    await me.type('Half a na'); await me.press('Escape'); await sleep(500);
    const now = await me.js("[!!document.querySelector('#left.cf-wide'), document.activeElement.closest('#cf-stack .ws-row')?.querySelector('.ws-title')?.textContent || '']");
    await me.check('S1', BACK, now[0] && now[1] === name, (now[0] ? 'the list is wide' : 'the list went back to names') + ', the keyboard stands on ' + J(now[1]) + ', the chat is still ' + J(name));
    await me.click('#crew-narrow'); await me.until("!document.querySelector('#left.cf-wide')", 2000);
  });

  const SAID = 'A crew list left at the replies opens with them again';
  await me.part([['S1', SAID]], async () => {
    try {
      await me.js("localStorage.setItem('starnet.crewrail.stop', 'mid')"); await me.reopen();
      if (!(await me.until("!!document.querySelector('#left.cf-mid')", 4000))) throw new CannotDo('the crew list did not come back at the replies');
      const said = () => me.js("[...document.querySelectorAll('#cf-stack .cf-said')].filter(x => x.checkVisibility()).map(x => x.textContent)");
      await me.untilThat(async () => (await said()).length, 4000); await sleep(800);
      const now = await said();
      await me.check('S1', SAID, now.length > 0, 'replies on the screen: ' + J(now));
    } finally { await me.js("localStorage.removeItem('starnet.crewrail.stop')"); await me.reopen(); await me.until("!document.querySelector('#left.cf-mid')", 4000); }
  });

  const LONG = 'A long list of chats stays folded to its newest while you look at it';
  await me.part([['S3', LONG]], async () => {
    await me.unfold('NOVA'); await sleep(800);
    const seen = new Set();
    for (let i = 0; i < 40; i++) { seen.add((await under('agent')).length); await sleep(60); }
    await me.check('S3', LONG, seen.size === 1 && [...seen][0] >= 3 && [...seen][0] < 11, 'chats on the screen over two and a half seconds: ' + [...seen].join(', '));
  });

  const REACH = 'The keyboard reaches the last chat of a folded list, and it is on the screen';
  const STOP = 'Folded again, Tab comes in on a chat you can see';
  await me.part([['S4', REACH], ['S4', STOP]], async () => {
    const list = '.cf-drawer[data-owner="agent"]';
    if ((await under('agent')).length > 3) throw new CannotDo('NOVA’s list is not folded');
    await me.js(`${ROWS}.find(r => r.closest('${list}')).focus()`);
    await me.press('ArrowDown'); await me.press('End'); await sleep(400);
    const at = await me.js(`(() => { const a = document.activeElement, r = a.getBoundingClientRect(), h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { chat: a.querySelector?.('.ws-title')?.textContent || a.id || a.tagName, seen: !!h && a.contains(h) }; })()`);
    await me.press('F10', { shift: true }); const has = (await menu()).length; await me.press('Escape');
    await me.check('S4', REACH, at.seen && /^Older job/.test(at.chat) && has === WANT.length, `the keyboard stands on ${J(at.chat)}, ${at.seen ? 'which is on the screen' : 'which is not on the screen'}, with ${has} options`);
    await me.click(list + ' [data-cf=older]', 'Show fewer'); await sleep(500);
    const stops = await me.js(`[...document.querySelectorAll('${list} .ws-row')].filter(r => r.tabIndex === 0).map(r => r.checkVisibility())`);
    await me.check('S4', STOP, stops.length === 1 && stops[0], 'places Tab stops at in the list, and whether each is on the screen: ' + J(stops));
  });
}

/* ═══════════════════════════ the list ═══════════════════════════ */

export const HABITS = [
  { id: 'H1', name: 'a chat keeps its own words and files', fn: habitOwnWords },
  { id: 'H2', name: 'Work keeps what you typed and whose result is whose', fn: habitWork },
  { id: 'H3', name: 'access is what the screen says it is', fn: habitAccess },
  { id: 'H4', name: 'what runs by itself runs when you said', fn: habitSchedules },
  { id: 'H5', name: 'first setup keeps every word you say', fn: habitFirstSetup },
  { id: 'H6', name: 'when something goes wrong, there is a way on', fn: habitFailures },
  { id: 'H7', name: 'an outside agent is never made to do a job twice', fn: habitOutsideAgent },
  { id: 'H8', name: 'a used crew list closes, and every chat has its options', fn: habitCrewList }
];

/** Run one habit on its own station and browser, and close both whatever happens. */
export async function runHabit(habit, { A, port, cdpPort, outDir, win }) {
  const scratch = createScratch('habit-' + habit.id);
  try {
    const me = new Station({ id: habit.id, A, port, cdpPort, outDir, win, scratch });
    try { await habit.fn(me); }
    catch (e) {
      if (!(e instanceof CannotDo)) throw e;
      await me.picture('_BLOCKED-' + habit.id);
      A.blocked(habit.id + ' ran to the end', e.message);
    } finally {
      await me.picture(habit.id);
      await me.shut();
      if (me.pageErrors.length) console.log('    page errors: ' + [...new Set(me.pageErrors)].slice(0, 4).join(' | '));
    }
  } finally { await scratch.dispose(); }
}
