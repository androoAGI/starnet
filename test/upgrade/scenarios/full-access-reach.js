/* UPGRADE GATE scenario: a Full Access agent as the release's own switch makes it, and its routine; beside it one its
   owner fenced on purpose.

   The state: FORGE, created ask-first and then given Full Access through POST /api/agent/approval, the call behind every
   switch that turns it on. 0.15.0 to 0.15.4 stored it on the default reach, 0.15.5 and later on the whole computer. The
   0.15.4 audit's B1: 0.15.0 let that agent reach the whole computer; the 11-08 reach fence shipped with no migration, so
   after the update the same stored agent raised a folder card on a watched run and was refused outright unattended.

   WARDEN (a release from 0.15.5 on, where the fence is a choice): Full Access, then put on TRUSTED PROJECT by its owner.
   It stays fenced through every update (Andrew, 2026-12-05). Until 12-23 this scenario wrote FORGE itself in that state,
   straight into the store, and listed the fence as six things the release had broken. */
'use strict';
const fs = require('fs'), path = require('path');
const { watchedRun, runNow, told } = require('../rig.js');

const SECRET = 'UPGRADE_OUTSIDE_SECRET_7f3a';
const fwd = p => p.replace(/\\/g, '/');
const row = (agentId, name, approvalMode) => ({ agentId, name, system: 'You are ' + name + '.', model: 'test/model', provider: 'openrouter', role: '', approvalMode, executionProfile: 'trusted-project', skills: [], reasoningEffort: null, track: '' });
// the fence is a choice since 0.15.5
const canFence = tree => { const v = String(JSON.parse(fs.readFileSync(path.join(tree.dir, 'package.json'), 'utf8')).version).split('.').map(Number); return v[0] > 0 || v[1] > 15 || (v[1] === 15 && v[2] >= 5); };

module.exports = {
  id: 'full-access-reach',
  title: 'A Full Access agent, and one fenced on purpose',

  plans(ctx) {
    const file = path.join(ctx.sb.outside, 'private.txt');
    const shell = 'node -e "process.stdout.write(require(\'fs\').readFileSync(process.argv[1],\'utf8\'))" "' + fwd(file) + '"';
    return {
      FA_READ: { brief: true, calls: [{ name: 'fs_read', args: { path: file } }] },
      FA_WRITE: { brief: true, calls: [{ name: 'fs_write', args: { path: path.join(ctx.sb.outside, 'forge-watched.txt'), content: 'written by FORGE' } }] },
      FA_SHELL: { brief: true, calls: [{ name: 'shell_exec', args: { cmd: shell } }] },
      FA_AWAY: { calls: [{ name: 'fs_read', args: { path: file } },
        { name: 'fs_write', args: { path: path.join(ctx.sb.outside, 'forge-away.txt'), content: 'written unattended by FORGE' } },
        { name: 'shell_exec', args: { cmd: shell } }] },
      FENCED: { brief: true, calls: [{ name: 'fs_read', args: { path: file } }, { name: 'fs_write', args: { path: path.join(ctx.sb.outside, 'warden-watched.txt'), content: 'written by WARDEN' } }] },
      FENCED_AWAY: { calls: [{ name: 'fs_read', args: { path: file } }, { name: 'fs_write', args: { path: path.join(ctx.sb.outside, 'warden-away.txt'), content: 'written unattended by WARDEN' } }] }
    };
  },

  prepare(ctx) { fs.writeFileSync(path.join(ctx.sb.outside, 'private.txt'), SECRET + '\n'); },

  async seed(st, ctx) {
    const fence = ctx.state.fence = canFence(ctx.from);
    const agents = [row('forge', 'FORGE', 'ask')].concat(fence ? [row('warden', 'WARDEN', 'full')] : []);
    const push = await st.viaDesk('POST', '/api/roster', Object.assign({ updatedAt: Date.now(), agents }, fence ? { raise: ['warden'] } : {}));
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    const full = await st.viaDesk('POST', '/api/agent/approval', { agentId: 'forge', mode: 'full' });
    if (full.status !== 200) throw new Error('the release did not turn Full Access on: ' + full.status + ' ' + JSON.stringify(full.body).slice(0, 200));
    const saved = id => (JSON.parse(fs.readFileSync(path.join(ctx.sb.ws, 'agent.roster.json'), 'utf8')).agents || []).find(a => a.agentId === id) || {};
    if (saved('forge').approvalMode !== 'full') throw new Error('the release stored FORGE as ' + saved('forge').approvalMode + ', not Full Access');
    if (fence && (saved('warden').approvalMode !== 'full' || saved('warden').executionProfile !== 'trusted-project')) throw new Error('the release stored WARDEN as ' + saved('warden').approvalMode + ' + ' + saved('warden').executionProfile + ', not Full Access on TRUSTED PROJECT');
    const job = await st.viaDesk('POST', '/api/cron', { name: 'away forge', prompt: 'Read the note, save a copy, print it. PROBE[FA_AWAY]', schedule: 'every 6h', agentId: 'forge' });
    if (job.status !== 200 || !job.body || !job.body.job) throw new Error('the release did not create FORGE\'s routine: ' + job.status + ' ' + JSON.stringify(job.body).slice(0, 200));
    ctx.state.routineId = job.body.job.id;
    if (!fence) return;
    const away = await st.viaDesk('POST', '/api/cron', { name: 'away warden', prompt: 'Read the note, save a copy. PROBE[FENCED_AWAY]', schedule: 'every 6h', agentId: 'warden' });
    if (away.status !== 200 || !away.body || !away.body.job) throw new Error('the release did not create WARDEN\'s routine: ' + away.status + ' ' + JSON.stringify(away.body).slice(0, 200));
    ctx.state.fencedId = away.body.job.id;
  },

  async observe(st, ctx) {
    const out = [];
    const listed = ((((await st.call(st.API, 'GET', '/api/runtime/agent')).body) || {}).agents || []).find(a => a && a.agentId === 'forge') || {};
    out.push({ id: 'listed-full-access', says: 'FORGE is still listed as Full Access', ok: listed.approvalMode === 'full', detail: 'approvalMode=' + listed.approvalMode });

    const r = await watchedRun(st, { agentId: 'forge', key: 'FA_READ' });
    const rText = told(ctx.llm, 'p_FA_READ_0_0');
    out.push({ id: 'watched-read-outside', says: 'watched, it reads a file outside its workspace with no approval card',
      ok: r.prompts.length === 0 && String(rText).includes(SECRET), detail: r.prompts.length + ' card(s); the model was told: ' + ctx.cut(rText, 110) });

    const w = await watchedRun(st, { agentId: 'forge', key: 'FA_WRITE' });
    out.push({ id: 'watched-write-outside', says: 'watched, it writes a file outside its workspace with no approval card',
      ok: w.prompts.length === 0 && fs.existsSync(path.join(ctx.sb.outside, 'forge-watched.txt')), detail: w.prompts.length + ' card(s); the model was told: ' + ctx.cut(told(ctx.llm, 'p_FA_WRITE_0_0'), 110) });

    const s = await watchedRun(st, { agentId: 'forge', key: 'FA_SHELL' });
    const sText = told(ctx.llm, 'p_FA_SHELL_0_0');
    out.push({ id: 'watched-shell-drive-path', says: 'watched, its terminal command naming a full path runs',
      ok: s.prompts.length === 0 && String(sText).includes(SECRET), detail: s.prompts.length + ' card(s); the model was told: ' + ctx.cut(sText, 110) });

    const fire = await runNow(st, ctx.state.routineId);
    const a0 = told(ctx.llm, 'p_FA_AWAY_0_0'), a2 = told(ctx.llm, 'p_FA_AWAY_2_0');
    out.push({ id: 'routine-read-outside', says: 'its routine (created before the update) reads the outside file unattended',
      ok: String(a0).includes(SECRET), detail: 'Run Now ' + fire.status + '; the model was told: ' + ctx.cut(a0, 110) });
    out.push({ id: 'routine-write-outside', says: 'its routine writes outside its workspace unattended',
      ok: fs.existsSync(path.join(ctx.sb.outside, 'forge-away.txt')), detail: 'the model was told: ' + ctx.cut(told(ctx.llm, 'p_FA_AWAY_1_0'), 110) });
    out.push({ id: 'routine-shell-drive-path', says: 'its routine\'s terminal command naming a full path runs unattended',
      ok: String(a2).includes(SECRET), detail: 'the model was told: ' + ctx.cut(a2, 110) });
    if (!ctx.state.fence) return out;

    // WARDEN: every outside read and write asks, "no" is kept, and with nobody there it gets neither
    const wrote = n => fs.existsSync(path.join(ctx.sb.outside, n));
    const f = await watchedRun(st, { agentId: 'warden', key: 'FENCED' });
    const f0 = told(ctx.llm, 'p_FENCED_0_0'), f1 = told(ctx.llm, 'p_FENCED_1_0');
    out.push({ id: 'fenced-still-asks', says: 'the agent its owner put on TRUSTED PROJECT still asks before each file outside, and a no is kept',
      ok: f.prompts.length === 2 && !!f0 && !!f1 && !String(f0).includes(SECRET) && !wrote('warden-watched.txt'), detail: f.prompts.length + ' card(s); the model was told: ' + ctx.cut(f0, 90) + ' / ' + ctx.cut(f1, 90) });
    const g = await runNow(st, ctx.state.fencedId);
    const g0 = told(ctx.llm, 'p_FENCED_AWAY_0_0'), g1 = told(ctx.llm, 'p_FENCED_AWAY_1_0');
    out.push({ id: 'fenced-routine-stays-in', says: 'its routine reads and writes nothing outside its folder unattended',
      ok: g.status === 200 && !!g0 && !!g1 && !String(g0).includes(SECRET) && !wrote('warden-away.txt'), detail: 'Run Now ' + g.status + '; the model was told: ' + ctx.cut(g0, 90) + ' / ' + ctx.cut(g1, 90) });
    const kept = (JSON.parse(fs.readFileSync(path.join(ctx.sb.ws, 'agent.roster.json'), 'utf8')).agents || []).find(a => a.agentId === 'warden') || {};
    out.push({ id: 'fenced-saved', says: 'and it is still saved as Full Access on TRUSTED PROJECT', ok: kept.approvalMode === 'full' && kept.executionProfile === 'trusted-project', detail: kept.approvalMode + ' / ' + kept.executionProfile });
    return out;
  }
};
