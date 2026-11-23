/* UPGRADE GATE scenario: the lead agent, part-way through its first interview.

   The state: a brand-new owner opened the release, created their Overseer, watched it wake, reached the first question of
   the interview, and closed the app. Everything is made by the release's own PAGE in a real (headless) browser: the
   first-run screens, WAKE, the awakening. What that leaves is in two places, the station's save file and the browser's
   own storage, and both travel through the update (the browser profile lives in the sandbox; the origin is the same
   port on every boot).

   After the update the owner must come back to THEIR station, not a "create your Overseer" screen; the Overseer must
   still be the one they named, still not marked as finished; and the interview must come back with its question.

   This is the scenario that runs the candidate's real page over state the released page wrote, so it is also where a
   page-side migration that throws shows up (an uncaught exception during the boot). */
'use strict';
const { openBrowser, FAKE_KEY } = require('../rig.js');
const path = require('path');

const NAME = 'NOVAGATE';
const ACTIVE = `((document.querySelector('.screen.active')||{}).id||'?')`;
const CONNECT_READY = `(() => { try { const s = document.getElementById('screen-connect'); if (!s || !s.classList.contains('active')) return false;
  return !!(document.getElementById('in-name') && document.getElementById('in-key') && document.getElementById('in-model') && document.getElementById('btn-wake')); } catch (e) { return false; } })()`;
const GAME = `(() => { try { const g = document.getElementById('screen-game'); return !!(g && g.classList.contains('active')); } catch (e) { return false; } })()`;
// the interview is asking: answer chips or the free-text box are on screen
const ASKING = `(() => { try { return document.querySelectorAll('#chat-panel .fnv-opts button, #chat-panel .fnv-custom-in, .fnv-opts button').length > 0; } catch (e) { return false; } })()`;
// a narration line is waiting for the reader to go on
const READ_GATE = `(() => { try { const p = document.querySelector('#chat-panel .fnv-dialogue.fnv-wait, .fnv-dialogue.fnv-wait'); return !!(p && p.querySelector('.fnv-more.show')); } catch (e) { return false; } })()`;

// read narration on (Space at each read gate) until the interview asks something
async function untilAsking(b, ms) {
  return b.waitFor(ASKING, ms, async () => { if (await b.eval(READ_GATE).catch(() => false)) await b.press('Space'); });
}
const saveOf = async st => { const r = await st.call(st.API, 'GET', '/api/save?agent=agent'); return (r.body && r.body.save) || null; };

module.exports = {
  id: 'lead-onboarding',
  title: 'The lead agent, mid-onboarding',
  fresh: true,       // the release's own first run founds the station
  mode: 'bare',      // the page in a browser tab is the owner's window

  async seed(st, ctx) {
    const b = await openBrowser(ctx.sb);
    try {
      await b.goto(st.B + '/');
      // boot veil -> first-run splash (one Enter) -> CREATE YOUR OVERSEER
      let advanced = false;
      const onConnect = await b.waitFor(CONNECT_READY, 90000, async () => { if (!advanced && (await b.eval(ACTIVE).catch(() => '?')) === 'screen-splash') { advanced = true; await b.press('Enter'); } });
      if (!onConnect) throw new Error('the release\'s first run never reached CREATE YOUR OVERSEER (active screen: ' + (await b.eval(ACTIVE).catch(() => '?')) + ')');
      const filled = await b.eval(`(() => { try {
        const set = (id, v) => { const el = document.getElementById(id); if (!el) return false; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; };
        const provider = document.querySelector('.prov[data-prov="openrouter"]'); if (!provider) return { ok: false, provider: false };
        provider.click();
        const nm = set('in-name', ${JSON.stringify(NAME)}), key = set('in-key', ${JSON.stringify(FAKE_KEY)}), model = set('in-model', 'test/model');
        return { ok: nm && key && model && provider.getAttribute('aria-pressed') === 'true', nm, key, model };
      } catch (e) { return { ok: false, err: e.message }; } })()`);
      if (!filled || !filled.ok) throw new Error('could not fill the release\'s connect screen: ' + JSON.stringify(filled));
      const clicked = await b.eval(`(() => { const w = document.getElementById('btn-wake'); if (!w) return 'NOTFOUND'; w.click(); return 'clicked'; })()`);
      if (clicked !== 'clicked') throw new Error('the release\'s WAKE control is not there');
      if (!(await b.waitFor(`!(${CONNECT_READY})`, 60000))) throw new Error('WAKE did not leave the connect screen on the release: "' + (await b.eval(`((document.getElementById('connect-msg')||{}).textContent||'').trim()`).catch(() => '')) + '"');
      if (!(await b.waitFor(GAME, 90000))) throw new Error('the release never reached the floor after WAKE (active screen: ' + (await b.eval(ACTIVE).catch(() => '?')) + ')');
      if (!(await untilAsking(b, 180000))) throw new Error('the release\'s awakening never reached its first question');
      await b.shot(path.join(ctx.evidence, 'seed-' + ctx.from.ref + '.png'));
      // leave it there a moment: the page's save reaches the station on its own schedule
      for (let i = 0; i < 40; i++) { const doc = await saveOf(st); if (doc && doc.agent && doc.agent.name === NAME) break; await new Promise(r => setTimeout(r, 250)); }
      const doc = await saveOf(st);
      if (!doc || !doc.agent || doc.agent.name !== NAME) throw new Error('the release\'s station holds no save for the new Overseer');
      if (doc.agent.onboarded !== false) throw new Error('the release stored the Overseer as onboarded=' + JSON.stringify(doc.agent.onboarded) + ' at the first question, not as mid-onboarding');
      ctx.state.createdAt = doc.agent.createdAt;
    } finally { await b.close(); }
  },

  async observe(st, ctx) {
    const out = [];
    const b = await openBrowser(ctx.sb);
    try {
      await b.goto(st.B + '/');
      // where the owner lands: the floor (their station), or a first-run screen (the station was not recognised)
      const landed = await b.waitFor(`(() => { const a = ${ACTIVE}; return a === 'screen-game' || a === 'screen-connect' || a === 'screen-splash' || a === 'screen-lineage'; })()`, 90000);
      const screen = await b.eval(ACTIVE).catch(() => '?');
      out.push({ id: 'opens-their-station', says: 'the owner comes back to their station, not a create-your-Overseer screen', ok: landed && screen === 'screen-game', detail: 'lands on ' + screen });

      const doc = await saveOf(st);
      const a = (doc && doc.agent) || {};
      out.push({ id: 'overseer-kept', says: 'the Overseer is still the one they named, still part-way through its interview',
        ok: a.name === NAME && a.onboarded === false && a.createdAt === ctx.state.createdAt, detail: 'name=' + a.name + ' onboarded=' + JSON.stringify(a.onboarded) + (a.createdAt === ctx.state.createdAt ? '' : ' (a different Overseer: createdAt changed)') });

      const asking = screen === 'screen-game' ? await untilAsking(b, 150000) : false;
      await b.shot(path.join(ctx.evidence, ctx.phase + '-' + ctx.tree.ref + '.png'));
      out.push({ id: 'interview-resumes', says: 'the interview comes back and asks its question', ok: asking === true,
        detail: asking ? 'answer choices on screen' : 'no question after 150 s (active screen ' + (await b.eval(ACTIVE).catch(() => '?')) + ')' });

      out.push({ id: 'page-boots-clean', says: 'the page boots over the stored state with no uncaught error', ok: b.exceptions.length === 0,
        detail: b.exceptions.length ? b.exceptions.length + ' uncaught: ' + ctx.cut(b.exceptions[0], 180) : 'no uncaught exception' });
    } finally { await b.close(); }
    return out;
  }
};
