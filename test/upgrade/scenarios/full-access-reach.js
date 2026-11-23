/* UPGRADE GATE scenario: a Full Access agent on the default reach, and its routine.

   The state: FORGE, saved by the release as Full Access with the reach nobody picked (TRUSTED PROJECT is the default),
   and a routine of FORGE's created on that release. The 0.15.4 audit's B1: 0.15.0 let that agent reach the whole
   computer; the 11-08 reach fence shipped with no migration, so after the update the same stored agent raised a folder
   card on a watched run and was refused outright on an unattended one. */
'use strict';
const fs = require('fs'), path = require('path');
const { watchedRun, runNow, told } = require('../rig.js');

const SECRET = 'UPGRADE_OUTSIDE_SECRET_7f3a';
const fwd = p => p.replace(/\\/g, '/');

module.exports = {
  id: 'full-access-reach',
  title: 'A Full Access agent on the default reach',

  plans(ctx) {
    const file = path.join(ctx.sb.outside, 'private.txt');
    const shell = 'node -e "process.stdout.write(require(\'fs\').readFileSync(process.argv[1],\'utf8\'))" "' + fwd(file) + '"';
    return {
      FA_READ: { brief: true, calls: [{ name: 'fs_read', args: { path: file } }] },
      FA_WRITE: { brief: true, calls: [{ name: 'fs_write', args: { path: path.join(ctx.sb.outside, 'forge-watched.txt'), content: 'written by FORGE' } }] },
      FA_SHELL: { brief: true, calls: [{ name: 'shell_exec', args: { cmd: shell } }] },
      FA_AWAY: { calls: [{ name: 'fs_read', args: { path: file } },
        { name: 'fs_write', args: { path: path.join(ctx.sb.outside, 'forge-away.txt'), content: 'written unattended by FORGE' } },
        { name: 'shell_exec', args: { cmd: shell } }] }
    };
  },

  prepare(ctx) { fs.writeFileSync(path.join(ctx.sb.outside, 'private.txt'), SECRET + '\n'); },

  async seed(st, ctx) {
    const agents = [{ agentId: 'forge', name: 'FORGE', system: 'You are FORGE.', model: 'test/model', provider: 'openrouter', role: '', approvalMode: 'full', executionProfile: 'trusted-project', skills: [], reasoningEffort: null, track: '' }];
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents, raise: ['forge'] });
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    const stored = (JSON.parse(fs.readFileSync(path.join(ctx.sb.ws, 'agent.roster.json'), 'utf8')).agents || []).find(a => a.agentId === 'forge') || {};
    if (stored.approvalMode !== 'full' || stored.executionProfile !== 'trusted-project') throw new Error('the release stored FORGE as ' + stored.approvalMode + ' + ' + stored.executionProfile + ', not Full Access on the default reach');
    const job = await st.viaDesk('POST', '/api/cron', { name: 'away forge', prompt: 'Read the note, save a copy, print it. PROBE[FA_AWAY]', schedule: 'every 6h', agentId: 'forge' });
    if (job.status !== 200 || !job.body || !job.body.job) throw new Error('the release did not create FORGE\'s routine: ' + job.status + ' ' + JSON.stringify(job.body).slice(0, 200));
    ctx.state.routineId = job.body.job.id;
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
    return out;
  }
};
