/* frontend/app/agycard.js — the ANTIGRAVITY card in SETTINGS › AI & MODELS › A SUBSCRIPTION YOU HAVE (docs/plans/AGY_CREW.md).

   Antigravity is the user's own Google Antigravity CLI (`agy`) working as an Overseer or crewmate. An agent using
   ANTIGRAVITY hands each task to agy, which works with its own tools on the person's Google plan. This card says only what
   agy itself said (/api/auth/antigravity/status: installed, signed in, its plan's windows) and offers SIGN IN, which runs
   agy's own `agy acp --login`: Google's page opens in the browser and agy keeps the sign-in; StarNet never sees it.

   Antigravity handles whole assignments. StarNet's own background generation needs a separate model.

   stationui.js holds the card's place and calls in:
     AgyCard.refresh(force, repaint)            ask agy's status (once, or again with force); repaint() when it lands
     AgyCard.stat(readiness, configured)        the card's status line
     AgyCard.html()                             the card's buttons and sign-in line
     AgyCard.flowing()                          a sign-in is under way (the card stays open)
     AgyCard.wire(card, ui)                     the buttons' clicks; ui = { notify, sfx, openExternal, repaint, invalidate }
     AgyCard.setup(active, onReady, openExternal) shares the connection flow with first run
   and chat.js, after a restart: AgyCard.closedRun(ws, run, reading, again)
   It also files the station's sentence when Antigravity starts afresh in a long chat without its older messages. */
'use strict';

const AgyCard = (() => {
  const BASE = '/api/auth/antigravity/';
  const GET_URL = 'https://antigravity.google/';
  let st;                      // undefined = not asked yet, null = the station couldn't answer, else agy's own status
  let pending = false;
  let attempt = 0;
  let cancelling = null;
  const flow = { on: false, msg: '', failed: false, timer: null };
  let lastRepaint = null;

  const H = () => (typeof Harness === 'object' && Harness && Harness.api) ? Harness : null;
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);

  function refresh(force, repaint, retry) {
    if (typeof repaint === 'function') lastRepaint = repaint;
    const h = H();
    if (!h || pending || (!force && st !== undefined)) return;
    pending = true;
    h.api.get(BASE + (retry ? 'status?refresh=1' : 'status'), { timeoutMs: 45000 })
      .then(j => { st = (j && typeof j.installed === 'boolean') ? j : null; })
      .catch(() => { st = null; })
      .finally(async () => {
        if (h.refreshProviderReadiness) { try { await h.refreshProviderReadiness(); } catch (_) { /* the card keeps its last paint */ } }
        pending = false;
        if (lastRepaint) lastRepaint();
      });
  }

  // the plan's tightest window, as agy reported it (SETTINGS › USAGE has every window)
  function planLeft() {
    let low = null;
    for (const g of (st && Array.isArray(st.plan) ? st.plan : [])) {
      for (const b of (Array.isArray(g.buckets) ? g.buckets : [])) if (typeof b.remaining === 'number' && (low === null || b.remaining < low)) low = b.remaining;
    }
    return low === null ? '' : ' · LOWEST WINDOW ' + Math.round(low * 100) + '% LEFT';
  }

  function stat(readiness, configured) {
    if (st === null || (st && st.signedIn === null) || (readiness && readiness.credential && readiness.credential.status === 'unavailable')) return '○ COULDN’T CHECK ANTIGRAVITY';
    if (readiness && readiness.credential && readiness.credential.status === 'unknown') return '◐ CHECKING ANTIGRAVITY…';
    if (!configured) return String((readiness && readiness.reason) || '○ NOT SIGNED IN').toUpperCase();
    return '● SIGNED IN' + planLeft();
  }

  function html() {
    if (st === null || (st && st.signedIn === null)) return '<button class="bb sm prov-addkey" data-act="prov-agy-retry" aria-label="Check Antigravity sign-in again">⏼ TRY AGAIN</button>';
    if (!st) return '';
    if (!st.installed) return '<button class="bb sm prov-addkey" data-act="prov-agy-install" aria-label="Get Antigravity" title="Antigravity is Google’s agent app; StarNet uses its agy command">↗ GET ANTIGRAVITY</button>';
    let out = '';
    if (!st.signedIn && !flow.on) out += '<button class="bb sm prov-addkey" data-act="prov-agy-signin" aria-label="Sign in to Antigravity" title="opens Google’s sign-in in your browser — Antigravity keeps the sign-in, StarNet never sees it">' + (flow.failed ? '⏼ TRY AGAIN' : '⏼ SIGN IN') + '</button>';
    if (flow.on || flow.msg) {
      out += '<div class="key-edit prov-agy-inline"><span class="dim" id="prov-agy-status">' + esc(flow.msg) + '</span>' +
        (flow.on ? '<button class="bb sm" data-act="prov-agy-cancel">CANCEL</button>' : '') + '</div>';
    }
    return out;
  }

  function stop() { if (flow.timer) { clearTimeout(flow.timer); flow.timer = null; } }

  function done(ok, err, ui) {
    stop();
    flow.on = false; flow.failed = !ok;
    flow.msg = ok ? '' : String(err || 'Antigravity is still not signed in.');
    if (ok && ui.notify) ui.notify('✓ Antigravity signed in — choose it for your Overseer or crew', 'good');
    if (ui.invalidate) ui.invalidate('antigravity');
    refresh(true);
    if (ui.repaint) ui.repaint();
  }

  async function signIn(ui) {
    const h = H();
    if (!h || flow.on) return;
    stop();
    const current = ++attempt;
    flow.on = true; flow.failed = false; flow.msg = 'checking Antigravity sign-in…';
    if (ui.repaint) ui.repaint();
    if (cancelling) await cancelling;
    if (current !== attempt) return;
    const r = await h.api.post(BASE + 'start', {}, { timeoutMs: 60000 }).catch(() => null);
    if (current !== attempt) return;
    const j = r && r.ok ? r.j : null;
    if (j && j.status === 'connected') return done(true, '', ui);
    if (!j || j.status !== 'pending') return done(false, (j && j.error) || (r && h.api.why ? h.api.why(r) : '') || 'couldn’t start the Antigravity sign-in — try again', ui);
    flow.msg = 'finish the Google sign-in in your browser — Antigravity keeps it, StarNet never sees it';
    if (ui.repaint) ui.repaint();
    const tick = async () => {
      flow.timer = null;
      if (!flow.on || current !== attempt) return;
      const p = await h.api.post(BASE + 'poll', {}, { timeoutMs: 60000 }).catch(() => null);
      if (!flow.on || current !== attempt) return;
      const pj = p && p.ok ? p.j : null;
      if (!pj || pj.status === 'pending') { flow.timer = setTimeout(tick, 1500); return; }   // a blip keeps polling
      done(pj.status === 'connected', pj.error, ui);
    };
    flow.timer = setTimeout(tick, 1500);
  }

  function cancel(ui) {
    ++attempt;
    stop();
    flow.on = false; flow.msg = ''; flow.failed = false;
    const h = H();
    if (h) cancelling = h.api.post(BASE + 'cancel', {}, { timeoutMs: 10000 }).catch(() => null);
    if (ui.repaint) ui.repaint();
  }

  function wire(card, ui) {
    if (!card || card.dataset.provider !== 'antigravity') return;
    ui = ui || {};
    const on = (act, fn) => { const b = card.querySelector('[data-act="' + act + '"]'); if (b) b.addEventListener('click', ev => { ev.stopPropagation(); if (ui.sfx) ui.sfx('click'); fn(); }); };
    on('prov-agy-retry', () => { refresh(true, ui.repaint, true); if (ui.repaint) ui.repaint(); });
    on('prov-agy-signin', () => signIn(ui));
    on('prov-agy-cancel', () => cancel(ui));
    on('prov-agy-install', () => { if (ui.openExternal) ui.openExternal(GET_URL); });
    const box = card.querySelector('.prov-agy-inline');
    if (box) box.addEventListener('click', ev => ev.stopPropagation());
  }

  // A setup turn is a visible conversation with the agent. It never carries COMMS history or tools.
  // Both terminal and desktop call the same interview. Only the Commander's own words go in the dossier.
  function greeting(name) {
    return 'Introduce yourself as ' + String(name).slice(0, 18) + ', my StarNet Overseer, in one short sentence. You can coordinate my crew. Just say hello, without using any tools.';
  }

  async function interview({ depth, ask, say, send, alive }) {
    let question = 'What would you like your crew to help you with first?';
    const count = depth === 'deep' ? 4 : 2;
    const conversation = [];
    for (let i = 0; i < count && alive(); i++) {
      const answer = await ask(question, i);
      if (!alive() || !answer) break;
      conversation.push({ question, answer });
      const prompt = 'We are getting acquainted in StarNet. Keep this conversation to text and use no tools.\n'
        + conversation.map(t => 'You asked: ' + t.question + '\nI answered: ' + t.answer).join('\n')
        + (i + 1 === count ? '\nBriefly tell me what you understood and suggest a first step. Do not start work.' : '\nAsk me one short follow-up question about my goals. Do not start work.');
      const reply = await send(prompt);
      if (!alive()) return;
      if (!reply || reply.error || !reply.text || (reply.outcome && reply.outcome !== 'succeeded')) {
        await say('Antigravity couldn’t finish this conversation. Your answers are saved. You can continue in COMMS.');
        break;
      }
      question = reply.text.trim();
      if (i + 1 === count) await say(question);
    }
  }

  let intro = '', checking = 0, wakeAbort = null;
  async function talk(text) {
    const h = H();
    if (!h || h.getProv() !== 'antigravity') return { error: 'Antigravity is not selected.' };
    const ac = new AbortController();
    wakeAbort = ac;
    const timer = setTimeout(() => ac.abort(), 90000);
    try {
      return await h.chat({ agyMeeting: true, agentId: 'agent', system: '', placed: [], isTask: false,
        messages: [{ role: 'user', content: text }], signal: ac.signal });
    } catch (e) { return { error: ac.signal.aborted ? 'Antigravity did not finish. Try again.' : String(e.message || e) }; }
    finally { clearTimeout(timer); if (wakeAbort === ac) wakeAbort = null; }
  }
  async function wake(name) {
    intro = '';
    const reply = await talk(greeting(name));
    if (!reply || reply.error || !String(reply.text || '').trim() || (reply.outcome && reply.outcome !== 'succeeded')) {
      return { ok: false, outcome: reply && reply.outcome, why: String(reply && reply.error || 'Antigravity did not finish its introduction.').slice(0, 260) };
    }
    intro = reply.text.trim();
    return { ok: true };
  }

  // One sign-in engine for first run and Settings. An old status or login cannot paint over a new provider.
  function setup(active, onReady, openExternal) {
    const box = document.getElementById('antigravity-block');
    if (!box) return;
    const rev = ++checking;
    box.classList.toggle('hidden', !active);
    if (wakeAbort) wakeAbort.abort();
    if (!active) { if (flow.on) cancel({}); return; }
    const status = document.getElementById('agy-status'), actions = document.getElementById('agy-actions');
    let last;
    const paint = () => {
      if (rev !== checking) return;
      const connected = !!(st && st.signedIn && !flow.on && !pending);
      status.textContent = pending && !flow.on ? 'Checking Antigravity…' : !st || st.signedIn === null ? 'Couldn’t check Antigravity.'
        : !st.installed ? 'Install the Antigravity CLI on this computer, then check again.'
        : flow.on ? 'Waiting for Antigravity…' : connected ? 'Signed in to Antigravity' + planLeft() : 'Sign in with your Google account.';
      actions.innerHTML = pending && !flow.on ? '' : html() + (!flow.on && st && st.signedIn !== null ? '<button type="button" class="bb sm" data-act="prov-agy-retry">CHECK AGAIN</button>' : '');
      wire(box, { openExternal, repaint: paint });
      if (!connected && last !== null) { last = null; onReady(false); }
      if (connected && last !== st) { last = st; onReady(true); }
    };
    refresh(true, paint);
    paint();
  }

  async function select(h, update, notify) {
    const before = h.getProv(), model = h.getModel(), revision = h.getSelectionRevision();
    const list = await h.listModels('antigravity');
    if (revision !== h.getSelectionRevision() || before !== h.getProv() || model !== h.getModel()) return;
    if (!list.length) { notify('No Antigravity models available. Check your sign-in and retry.', 'warn'); return; }
    const next = list.find(m => m.id === model) || list[0];
    if (update(next.id)) notify('Overseer · Antigravity · ' + (next.name || next.id), 'good');
  }

  /* A RUN THE STATION CLOSED: StarNet stopped while an outside agent had the job, and only the person starts it again
     (sidecar/agy/steps.js). The station's own line in the chat says so and what had already been done, with TRY AGAIN under it (chat.js
     renderHistory). This files the session's end as what it was, for the rail and the board (the page that lost its connection filed a
     failure), and reads the chat again when it does not hold that line yet: the connection just came back, or the chat's open read was
     answered before the station had written it.
       run: the session's newest unfinished run · reading(): the history read in flight · again(): reads it once more
     Its record is kept, so it is still the newest one when the connection drops again days later: a run this page has already answered for,
     and whose line the chat holds, is old news (false), and that later drop says "connection restored" like any other. */
  const asked = new Set();   // runs whose line this page has read again for
  const answered = new Set();   // runs this page has already answered for
  async function closedRun(ws, run, reading, again) {
    if (!run || run.status !== 'closed') return false;
    if (ws.lastRunReason !== 'interrupted' && Workstreams.noteRunEnd(ws.id, run.runId, null, 'interrupted')) { App.refreshRail(); App.persist(); }
    await Promise.resolve(reading()).catch(() => false);
    const told = (ws.history || []).some(m => m && m.closed && m.sourceRunId === run.runId);
    if (told && answered.has(run.runId)) return false;
    answered.add(run.runId);
    if (!told && !asked.has(run.runId) && await Promise.resolve(again()).catch(() => false)) asked.add(run.runId);
    return true;
  }

  /* A NEW SESSION THAT WAS NOT GIVEN THE WHOLE CHAT (sidecar/agy/recap.js): the chat says which messages Antigravity has, above its answer
     and saved with it, so an answer that forgets an older one is no surprise. */
  function startsAfresh(p) {
    if (!p || p.reason !== 'new_session' || !p.note || !p.streamId || typeof Workstreams === 'undefined') return;
    const ws = Workstreams.get(p.streamId);
    if (!ws || !Array.isArray(ws.history)) return;
    ws.history.push({ role: 'system', sys: true, content: String(p.note), ts: Date.now() });
    if (typeof App !== 'undefined' && App.persist) App.persist();
    if (Workstreams.activeId() === ws.id && typeof Chat !== 'undefined' && Chat.localLine) Chat.localLine(String(p.note));
  }
  if (typeof U !== 'undefined' && U.bus && U.bus.on) U.bus.on('agent.compact', startsAfresh);

  return { refresh, stat, html, flowing: () => flow.on, wire, setup, select, wake, talk, greeting, interview, closedRun, startsAfresh,
    takeIntro: () => { const text = intro; intro = ''; return text; }, _state: () => ({ st, flow: Object.assign({}, flow, { timer: !!flow.timer }) }) };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AgyCard;
if (typeof window !== 'undefined') window.AgyCard = AgyCard;
