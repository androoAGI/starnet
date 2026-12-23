/* node test/close-asks.test.js — closing the window while an agent works asks first (0.17.0 release hold, item 26a).

   The page's STAY / CLOSE ANYWAY card existed and nobody saw it: the shell hid the window at once and, with nothing scheduled
   or connected, quit. Three links make the question reach the person, each proved here:
     1. a REAL station says how many agents are working (a run held at a provider), and that it still arms nothing;
     2. the shell brings the window back and asks instead of quitting (its source; close_ask.rs carries the rule's own tests);
     3. the page draws that same card, with the station's count, answers that it is up, and CLOSE ANYWAY still closes. */
'use strict';
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { createMockServer } = require('./helpers/mock-http.js');
const { readTauriSource } = require('./helpers/tauri-source.js');
const Q = require('../frontend/app/quitguard.js');
const wait = ms => new Promise(r => setTimeout(r, ms));

// a document just real enough for the card: the words, the two buttons, and what is on screen
function page() {
  const body = [];
  const node = () => ({
    className: '', innerHTML: '', on: {}, kids: {}, parentNode: null,
    addEventListener(t, f) { this.on[t] = f; },
    querySelector(sel) { return this.kids[sel] || (this.kids[sel] = node()); },
  });
  return { body: { appendChild(n) { n.parentNode = this; body.push(n); }, removeChild(n) { body.splice(body.indexOf(n), 1); } }, createElement: node, shown: () => body.slice() };
}

(async () => {
  // ---- 1. the station ----
  const held = [];
  const up = await createMockServer((req, res) => {
    if (/\/models/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'groq-test', context_length: 8000 }] })); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    held.push(() => res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }) + '\n\ndata: [DONE]\n\n'));
  });
  const env = { STARNET_FULL_ACCESS: '1', GROQ_BASE_URL: up.url + '/v1', STARNET_GROQ_API_KEY: 'groq-close', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', SKYNET_THREAD_MINE: '0', SKYNET_SKILL_REVIEW: '0' };
  for (const n of ['DEFAULT_MODEL', 'FALLBACK_MODELS', 'KEY_POOL_GROQ']) for (const p of ['', 'STARNET_', 'SKYNET_']) env[p + n] = '';
  const fx = SidecarFixture.create({ prefix: 'close-asks-', env });
  const armed = async () => (await fx.json('GET', '/api/lifecycle/armed')).body;
  const run = agentId => fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId, streamId: 'chat-' + agentId, provider: 'groq', model: 'groq-test', messages: [{ role: 'user', content: 'say done' }] }) }).then(r => r.text());
  const until = async (what, test) => { for (let i = 0; i < 200; i++) { if (await test()) return true; await wait(50); } A.ok(false, 'timed out: ' + what); return false; };
  try {
    await fx.start();
    const idle = await armed();
    A.eq([idle.armed, idle.working], [false, 0], 'an idle station: nothing armed, nobody working');
    const one = run('agent'), two = run('scout');
    await until('both runs at the provider', () => held.length === 2);
    const busy = await armed();
    A.eq(busy.working, 2, 'two agents with a run in flight are counted');
    A.eq([busy.armed, busy.reasons], [false, []], 'and still arm nothing: a working agent never keeps StarNet in the tray by itself');
    held.splice(0).forEach(end => end());
    await Promise.all([one, two]);
    await until('the count returns to zero', async () => { held.splice(0).forEach(end => end()); return (await armed()).working === 0; });
    A.eq((await armed()).working, 0, 'once they are done nobody is asked about');
  } finally { held.splice(0).forEach(end => end()); await fx.dispose(); await up.close(); }

  // ---- 2. the shell ----
  const main = readTauriSource();
  const close = A.fnBody(main, 'pub(crate) fn decide_close('), ask = A.fnBody(main, 'fn ask_before_quit(');
  const at = close.indexOf('LifecycleProbe::Armed(l) if person && ask_before_quit(app, st, l.working) => {}');
  A.ok(at > close.indexOf('LifecycleProbe::Ambiguous =>') && at < close.indexOf('drain_and_kill_sidecar(st)'), 'the close asks after "armed" and "no answer" are decided and before anything is stopped');
  A.ok(ask.indexOf('close_exit_pending.store(false') > 0 && ask.indexOf('close_exit_pending.store(false') < ask.indexOf('show_main_window(app)') && ask.indexOf('show_main_window(app)') < ask.indexOf('CLOSE_ASK_EVENT'),
    'it lets go of the held exit, brings the window back, then has the page ask');
  A.ok(/decide_close\(&app2, st, true\)/.test(main) && /decide_close\(app, st, false\)/.test(A.fnBody(main, 'pub(crate) fn terminal_sessions_over(')), 'a person closing the window is asked; the end of a terminal session never opens a window');
  A.ok(new RegExp('CLOSE_ASK_EVENT: &str = "' + Q.SHELL_ASKS + '"').test(main), 'the shell and the page name the same event');
  A.ok(/commands_lifecycle::starnet_close_asked,/.test(main) && /close_ask\.shown\(\)/.test(A.fnBody(main, 'fn starnet_close_asked(')), 'and the page can answer');

  // ---- 3. the page, wired as the app wires it ----
  const doc = page(), calls = []; let shellAsks = null, onClose = null, destroyed = 0;
  const win = { __TAURI__: {
    core: { invoke: async cmd => { calls.push(cmd); } },
    event: { listen: async (name, fn) => { if (name === Q.SHELL_ASKS) shellAsks = fn; } },
    window: { getCurrentWindow: () => ({ onCloseRequested: async fn => { onClose = fn; }, destroy: async () => { destroyed += 1; } }) } } };
  globalThis.document = Object.assign(doc, { readyState: 'complete' });
  try {
    A.eq(await Q.install(win), true, 'the guard installs in the desktop app');
    // the X: this page knows of no run (a phone started it), so it draws nothing; the shell asks
    const ev = { prevented: false, preventDefault() { this.prevented = true; } };
    await onClose(ev);
    A.eq([ev.prevented, doc.shown().length], [true, 0], 'the page alone would have said nothing');
    if (!shellAsks) { A.ok(false, 'the page never listens for the shell'); return A.report('close-asks'); }
    shellAsks({ payload: { working: 2 } });
    A.eq(doc.shown().length, 1, 'the card is on screen');
    A.ok(/2 AGENTS ARE STILL WORKING - CLOSING STARNET KILLS THEIR RUNS\./.test(doc.shown()[0].innerHTML) && /STAY/.test(doc.shown()[0].innerHTML) && /CLOSE ANYWAY/.test(doc.shown()[0].innerHTML), 'the question that existed, in its words, with the station\'s count');
    A.eq(calls, ['starnet_close_asked'], 'the page tells the shell the question is up');
    shellAsks({ payload: { working: 1 } });
    A.eq(doc.shown().length, 1, 'asked again: one card, never two');
    doc.shown()[0].querySelector('#qg-stay').on.click();
    A.eq([doc.shown().length, destroyed], [0, 0], 'STAY: the card goes and StarNet stays');
    shellAsks({ payload: { working: 1 } });
    doc.shown()[0].querySelector('#qg-close').on.click();
    await wait(20);
    A.eq([doc.shown().length, destroyed], [0, 1], 'CLOSE ANYWAY closes');
    // a page that cannot draw the card must not claim it did: the shell then lets the next close through
    calls.length = 0; doc.createElement = () => { throw new Error('no document'); };
    try { shellAsks({ payload: { working: 1 } }); } catch (_) {}
    A.eq(calls, [], 'a card that could not be drawn is never answered for');
  } finally { delete globalThis.document; }
  A.report('close-asks');
})().catch(e => { console.error(e); process.exit(1); });
