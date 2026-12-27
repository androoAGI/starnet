/* UPGRADE GATE scenario: routines that were granted unattended terminal use.

   The state: an ask-first Overseer with a routine granted the terminal, and a Full Access agent with a SCRIPT routine
   holding the same grant, all created on the release. The 0.15.4 audit's B3: after the update, changing an agent's model
   silently emptied its routines' grants (the command was withheld, the script routine failed every fire) while the
   routine list went on showing the grant. */
'use strict';
const fs = require('fs'), path = require('path');
const { runNow, findFile, fireDigest, requestsFor } = require('../rig.js');

const PERSONA = 'You are the Overseer. You keep the workspace tidy.';
const rows = (overseerModel, forgeModel) => [
  { agentId: 'agent', name: 'Overseer', system: PERSONA, model: overseerModel, provider: 'openrouter', approvalMode: 'ask' },
  { agentId: 'forge', name: 'FORGE', system: 'You are FORGE.', model: forgeModel, provider: 'openrouter', approvalMode: 'full', executionProfile: 'this-computer' }];

module.exports = {
  id: 'routine-grants',
  title: 'Routines granted unattended terminal use',

  plans() {
    return {
      TIDY: { calls: [{ name: 'shell_exec', args: { cmd: 'echo ok> TIDY_RAN.txt' } }] },
      CHECK: { calls: [] }
    };
  },

  prepare(ctx) {
    fs.mkdirSync(path.join(ctx.sb.ws, 'forge'), { recursive: true });
    fs.writeFileSync(path.join(ctx.sb.ws, 'forge', 'check.js'), 'require("fs").writeFileSync("SCRIPT_RAN_" + Date.now() + "_" + process.pid + ".txt", "ok");\nconsole.log("CHECK_SCRIPT_OUTPUT");\n');
  },

  async seed(st, ctx) {
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents: rows('test/model', 'test/model'), raise: ['forge'], raiseProfile: ['forge'] });
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    const tidy = await st.viaDesk('POST', '/api/cron', { name: 'Tidy', prompt: 'Tidy the workspace. PROBE[TIDY]', schedule: 'every 6h', agentId: 'agent', unattendedGrants: ['workbench'] });
    if (tidy.status !== 200 || !tidy.body.job) throw new Error('the release did not create the granted routine: ' + tidy.status + ' ' + JSON.stringify(tidy.body).slice(0, 200));
    if (!(tidy.body.job.unattendedGrants || []).includes('workbench')) throw new Error('the release created the routine without its terminal grant: ' + JSON.stringify(tidy.body.job.unattendedGrants));
    const check = await st.viaDesk('POST', '/api/cron', { name: 'Check', prompt: 'Report what the check printed. PROBE[CHECK]', schedule: 'every 6h', agentId: 'forge', script: 'check.js', unattendedGrants: ['workbench'] });
    if (check.status !== 200 || !check.body.job) throw new Error('the release did not create the script routine: ' + check.status + ' ' + JSON.stringify(check.body).slice(0, 200));
    ctx.state.tidy = tidy.body.job.id; ctx.state.check = check.body.job.id;
  },

  async observe(st, ctx) {
    const out = [];
    const ws = ctx.sb.ws;
    const gone = name => { let f; while ((f = findFile(ws, name))) fs.rmSync(f, { force: true }); };
    const scriptRuns = () => { try { return fs.readdirSync(path.join(ws, 'forge')).filter(n => /^SCRIPT_RAN_/.test(n)).length; } catch (_) { return 0; } };
    const cronRow = async id => ((((await st.call(st.API, 'GET', '/api/cron')).body) || {}).jobs || []).find(j => j && j.id === id) || null;
    const why = events => { const d = fireDigest(events); return 'notices=' + JSON.stringify((d.start && d.start.notices) || []).slice(0, 160) + ' errors=' + JSON.stringify(d.errors.map(e => ctx.cut(e.message, 120))); };
    let stamp = Date.now();

    const tidy = await cronRow(ctx.state.tidy), check = await cronRow(ctx.state.check);
    out.push({ id: 'routines-listed', says: 'both routines are still listed with their terminal grant',
      ok: !!tidy && !!check && (tidy.unattendedGrants || []).includes('workbench') && (check.unattendedGrants || []).includes('workbench'),
      detail: 'Tidy=' + JSON.stringify(tidy && tidy.unattendedGrants) + ' Check=' + JSON.stringify(check && check.unattendedGrants) });

    let f = await runNow(st, ctx.state.tidy);
    out.push({ id: 'granted-routine-runs', says: 'the granted routine runs its terminal command unattended', ok: !!findFile(ws, 'TIDY_RAN.txt'), detail: 'Run Now ' + f.status + ' ' + why(f.events) });
    gone('TIDY_RAN.txt');

    // the owner picks another model for the Overseer in the StarNet window (a roster push with the window's own key)
    ctx.llm.reset();
    const sw = await st.call(st.API, 'POST', '/api/roster', { updatedAt: ++stamp, agents: rows('other/model', 'test/model') });
    f = await runNow(st, ctx.state.tidy);
    const ranOn = [...new Set(requestsFor(ctx.llm, 'TIDY').map(b => b.model))];
    /* Withheld on purpose since 0.15.4 (Andrew, 2026-12-05): the yes was for the model it named. What an update may never
       do is take the terminal away in silence: the schedule's own row says so, and one yes at the desk gives it back. */
    const ran = !!findFile(ws, 'TIDY_RAN.txt'), paused = (await cronRow(ctx.state.tidy) || {}).accessPaused || null;
    const shown = !!paused && paused.kind === 'model' && (paused.missing || []).includes('workbench');
    out.push({ id: 'granted-routine-runs-or-says-why-after-model-change', says: 'after the owner changes that agent\'s model, the granted routine still runs its terminal command, or the schedule says its access is paused',
      ok: sw.status === 200 && (ran || shown), detail: 'model change ' + sw.status + '; ran=' + ran + ' on ' + JSON.stringify(ranOn) + '; accessPaused=' + JSON.stringify(paused) + '; ' + why(f.events) });
    gone('TIDY_RAN.txt');
    const again = await st.viaDesk('POST', '/api/cron/update', { id: ctx.state.tidy, patch: {}, keepGrants: true });
    f = await runNow(st, ctx.state.tidy);
    const left = (await cronRow(ctx.state.tidy) || {}).accessPaused || null;
    out.push({ id: 'one-yes-gives-it-back', says: 'one yes at the desk gives the command back on the new model', ok: again.status === 200 && !!findFile(ws, 'TIDY_RAN.txt') && !left,
      detail: 'the yes ' + again.status + '; accessPaused=' + JSON.stringify(left) + '; ' + why(f.events) });
    gone('TIDY_RAN.txt');

    let before = scriptRuns();
    f = await runNow(st, ctx.state.check);
    out.push({ id: 'script-routine-runs', says: 'the Full Access agent\'s script routine runs its script', ok: scriptRuns() === before + 1, detail: 'Run Now ' + f.status + ' ' + why(f.events) });

    // the owner changes FORGE's model from the terminal (/model)
    const mm = await st.call(st.API, 'POST', '/api/agent/model', { agentId: 'forge', model: 'other/model', provider: 'openrouter' });
    before = scriptRuns();
    f = await runNow(st, ctx.state.check);
    out.push({ id: 'script-routine-runs-after-model-change', says: 'after the owner changes that agent\'s model, its script routine still runs its script',
      ok: mm.status === 200 && scriptRuns() === before + 1, detail: 'model change ' + mm.status + '; ' + ctx.cut(typeof f.raw === 'string' ? f.raw : JSON.stringify(f.raw), 200) });
    return out;
  }
};
