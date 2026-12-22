/* node test/group-update-wait.test.js — an update that waits for the agents, and the replies still queued in a group chat.

   The graceful drain (sidecar/update-preparation.js) lets the runs that were live when it began finish and refuses every new one. A
   group's queued reply gets its run id only when its turn comes, so each one was a NEW run: the pump went on claiming them, the station
   refused them, and every reply still owed ended "failed". They stay queued now, say what they wait on, start by themselves when the
   update is cancelled, and are still there to continue after the restart.
   REAL: the group coordinator, the run table, the barrier, the recovery point. STAND-IN: the model call (admit, ask the barrier, work,
   release, in the order sidecar/index.js does it). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const RunTable = require('../sidecar/run-table.js');
const Recovery = require('../sidecar/station-recovery.js');
const { writeFileDurable } = require('../sidecar/durable-write.js');
const { makeUpdatePreparation } = require('../sidecar/update-preparation.js');
const { makeGroupSessions } = require('../sidecar/group-sessions.js');
const { readSidecarSource } = require('./helpers/source.js');

const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what) { for (let n = 0; n < 600; n++) { if (await fn()) return; await wait(10); } throw new Error('timed out: ' + what); }

function station(root) {
  const s = { ran: [], refused: 0, gate: null, late: null };
  let n = 0;
  s.runTable = RunTable.makeRunTable({ now: () => Date.now(), note: () => {} });
  s.prep = makeUpdatePreparation({ fs, path, recovery: Recovery, writeDurable: writeFileDurable, workspaceRoot: root,
    now: () => Date.now(), newId: () => 'point-' + (++n), appVersion: () => '0.16.0',
    liveRuns: () => s.runTable.size(), liveRunList: () => s.runTable.live(), abortRuns: () => s.runTable.stopAll('update'),
    drainSettleMs: 30, drainPollMs: 10 });
  s.api = makeGroupSessions({ fs, path, root, now: () => Date.now(), id: () => 'g' + process.hrtime.bigint().toString(36) + (++n), log: m => { throw new Error(m); },
    roster: () => [{ id: 'agent', name: 'Lead' }, { id: 'peer', name: 'Peer' }],
    holding: () => s.prep.isFrozen() || s.prep.isDraining(),
    execute: async o => {
      const run = s.runTable.admit({ runId: o.runId, agentId: o.t.agentId, source: 'group' });
      try {
        if (s.late) await s.late();
        const no = s.prep.refusesRun({ runId: o.runId, agentId: o.t.agentId });
        if (no) { s.refused++; throw Object.assign(new Error(no.message), { code: no.code }); }
        s.ran.push(o.t.agentId);
        if (s.gate) await s.gate;
        return { reason: 'done', messages: [{ role: 'assistant', content: o.t.agentId + ' answered' }] };
      } finally { run.release(); }
    } });
  return s;
}
const turns = async (s, id) => (await s.api.get(id)).turns.map(t => [t.agentId, t.state]);

(async () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'group-update-'));
  const root = path.join(sandbox, 'workspaces');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'agent.save.json'), JSON.stringify({ version: 5, updatedAt: 9, agent: { id: 'agent' } }));
  let s = station(root), open;
  try {
    await s.api.ready;
    const g = await s.api.create({ members: ['agent', 'peer'], title: 'Update group' });

    /* ---- 1. WAIT, then CANCEL: the reply under way finishes, the queued one waits and then runs by itself ---- */
    s.gate = new Promise(r => { open = r; });
    await s.api.send(g.id, { key: 'one', text: 'Both of you', all: true });
    await until(() => s.ran.length === 1, 'the first reply is at work');
    A.eq((await s.prep.prepare({ targetVersion: '0.17.0', waitForRuns: true, browserStore: {} })).draining, true, '(1) the update waits for the reply under way');
    open(); s.gate = null;
    await until(async () => (await s.api.get(g.id)).turns[0].state === 'completed', 'the reply under way ends');
    await wait(60);
    let got = await s.api.get(g.id);
    A.eq(got.turns.map(t => [t.agentId, t.state]), [['agent', 'completed'], ['peer', 'queued']], '(1) the reply still owed stays queued, it does not fail');
    A.eq([s.ran.length, s.refused], [1, 0], '(1) and no run was even asked for');
    A.ok(/update/i.test(got.turns[1].reason || ''), '(1) its row says it waits on the update: ' + JSON.stringify(got.turns[1].reason));
    const rev = got.revision; await wait(600);
    A.eq((await s.api.get(g.id)).revision, rev, '(1) said once, not written again at every look');
    await s.prep.cancel();
    await until(async () => (await s.api.get(g.id)).turns[1].state === 'completed', 'the queued reply runs after the cancel');
    got = await s.api.get(g.id);
    A.eq(got.messages.slice(-2).map(m => m.content), ['agent answered', 'peer answered'], '(1) cancelled: the reply came, with nobody pressing anything');
    A.ok(!got.paused, '(1) and the group was never paused');

    /* ---- 2. A reply claimed in the same moment the wait begins is put back, not failed ---- */
    s.late = async () => { s.late = null; const run = s.runTable.admit({ runId: 'elsewhere', agentId: 'other' }); s.live = run; s.prep.prepare({ targetVersion: '0.17.0', waitForRuns: true, browserStore: {} }); };
    const real = s.runTable.live; s.runTable.live = () => real().filter(r => r.runId === 'elsewhere');   // the list the drain took did not have it yet
    await s.api.send(g.id, { key: 'two', text: '@Peer once more' });
    await until(() => s.refused === 1, 'the station refuses the late one');
    await until(async () => (await s.api.get(g.id)).turns.at(-1).state !== 'connecting', 'and the group hears it');
    A.eq((await turns(s, g.id)).at(-1), ['peer', 'queued'], '(2) refused by the update: back in the queue');
    s.runTable.live = real;

    /* ---- 3. THE RESTART: the update went through; the reply is still owed and CONTINUE runs it ---- */
    s.live.release();
    await until(() => s.prep.status().ready, 'the recovery point is captured');
    A.eq((await turns(s, g.id)).at(-1), ['peer', 'queued'], '(3) still queued at the recovery point');
    A.eq([s.ran.length, s.refused], [2, 1], '(3) with no further try under the barrier');
    s.api.close(); await wait(300);
    const before = s; s = station(root); await s.api.ready;
    got = await s.api.get(g.id);
    A.eq([got.turns.at(-1).state, got.paused], ['queued', true], '(3) after the restart it is queued in a paused group: CONTINUE is offered');
    A.ok(!got.turns.some(t => ['failed', 'interrupted'].includes(t.state)), '(3) and nothing reads as failed');
    await s.api.control(g.id, { action: 'resume' }); await s.api.idle(g.id);
    A.eq((await turns(s, g.id)).at(-1), ['peer', 'completed'], '(3) CONTINUE gets the reply');
    A.eq(before.ran.length, 2, '(3) the old station started nothing after it closed');

    /* ---- 4. THE STATION WIRES IT ---- */
    const src = readSidecarSource(), at = src.indexOf("require('./group-sessions.js').makeGroupSessions({");
    A.ok(at > 0 && /\n\s*holding: \(\) => updateHolding\(\)|[{,] holding: \(\) => updateHolding\(\)|holding: updateHolding\b/.test(src.slice(at, at + 1400).replace(/\/\/[^\n]*/g, '')), '(4) index.js gives the groups the station\'s own update barrier');
  } finally { s.api.close(); fs.rmSync(sandbox, { recursive: true, force: true }); }
  A.report('group-update-wait');
})().catch(e => { console.error(e); process.exit(1); });
