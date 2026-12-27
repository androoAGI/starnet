'use strict';
/* WHICH STEP KEEPS A LINE FROM FINISHING (sidecar/routing/line-desks.js, 0.17.0 review R12-68), over the real compiler: a step that cannot run
   stops a job at the door only when every way through the line has to pass it. A FILTER, a SPLITTER that takes turns and a LOOP's exits leave
   the job a way round it; a COPY split does not. And the same question on a station: Full Access, an access that brings its own computer and
   an outside agent need no desk. The doors themselves are driven in test/routing.line-desk.e2e.test.js. */
const A = require('./_assert.js');
const P = require('../frontend/app/pipeline.js');
const { blockedStep, makeLineDesks } = require('../sidecar/routing/line-desks.js');
const { makeTriggerRunner } = require('../sidecar/routing/trigger-runner.js');

/* A floor drawn in letters, one per tile (a belt next to a step belongs to it, so ways keep a tile apart): > < ^ v belts, a-z a step whose agent has that letter, I an INBOX, O an OUTBOX, F a FILTER (code goes
   south, all else east), S a SPLITTER (it copies when its ways meet at a JOINER), J a JOINER, G a LOOP gate (done east, back north). Every
   machine that work passes through hands on to the east, unless `turn` says otherwise. */
const KIND = { I: 'intake', O: 'outbox', F: 'filter', S: 'splitter', J: 'joiner', G: 'loop' }, DIR = { '>': 'E', '<': 'W', '^': 'N', v: 'S' };
function floor(rows, more) {
  const props = [], belts = [], extra = more || {}, seen = {};
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    if (DIR[c]) belts.push({ x, y, dir: DIR[c] });
    if (/[FSJG]/.test(c)) belts.push({ x, y, dir: 'E' });
    if (!/[A-Za-z]/.test(c) || c === 'v') return;
    seen[c] = (seen[c] || 0) + 1;
    const id = c + (seen[c] > 1 ? seen[c] : '');
    props.push(Object.assign({ id, t: KIND[c] || 'bay', x, y, w: 1, h: 1 }, KIND[c] ? {} : { agentId: c },
      c === 'F' ? { routes: { code: 'S' }, def: 'E' } : c === 'G' ? { done: 'E' } : {}, extra[id]));
  }));
  const plan = P.compileRoutingPlan({ props, belts });
  A.eq(plan.errors.filter(e => !e.warn), [], 'the floor compiles: ' + rows.join(' / '));
  return plan;
}
// the step that is in the way when the agents named in `bare` have no desk, for a job that comes in at `at`
const block = (plan, at, bare) => blockedStep(plan, at, agentId => !bare.includes(agentId));
const each = (plan, at, table, what) => { for (const [bare, want] of table) A.eq(block(plan, at, bare), want, what + ', no desk for "' + bare + '"'); };

each(floor(['I>a>b>c>O']), 'a', [['', null], ['a', 'a'], ['b', 'b'], ['c', 'c'], ['cb', 'b']], 'a straight line');
{ // a job that starts at a later step does not pass the earlier ones
  const plan = floor(['I>a>b>c>O']);
  A.eq([block(plan, 'b', 'a'), block(plan, 'c', 'ab'), block(plan, 'b', 'c')], [null, null, 'c'], 'from the step it starts at');
  A.eq([blockedStep(null, 'a', () => false), blockedStep(plan, null, () => false)], [null, null], 'no plan, or no step to start at: nothing to say');
}
each(floor(['I>a>F>b>d>O', '    v', '    c>O']), 'a', [['', null], ['b', null], ['c', null], ['d', null], ['a', 'a'], ['bc', 'c'], ['cd', 'c']], 'a FILTER');
each(floor(['I>a>S>b>O', '    v', '    c>O']), 'a', [['', null], ['b', null], ['c', null], ['a', 'a'], ['bc', 'b']], 'a SPLITTER that takes turns');
const COPY = ['I>a>S>b>v', '    v   v', '    c>>>J>d>O'];
each(floor(COPY), 'a', [['', null], ['a', 'a'], ['b', 'b'], ['c', 'c'], ['d', 'd']], 'a COPY split with its JOINER');
each(floor(['I>S>b>v', '  v   v', '  c>>>J>d>O']), 'b', [['', null], ['b', 'b'], ['c', 'c'], ['d', 'd']], 'a COPY split right at the INBOX: every branch starts with it');
each(floor(['I>a>S>F>b>>>v', '    v v     v', '    v v     v', '    v e>>>v v', '    v     v v', '    c>>>>>>>J>d>O']), 'a', [['', null], ['b', null], ['e', null], ['c', 'c'], ['be', 'e'], ['d', 'd']], 'a FILTER inside one copy');
// the way back is only taken when the reviewer asks for changes, the way on by every job that is approved
each(floor(['  v<<<<', '  v   ^', 'I>a>b>G>c>O']), 'a', [['', null], ['c', 'c'], ['b', 'b'], ['a', 'a']], 'a LOOP and the step behind it');
each(floor(['  v<x<<', '  v   ^', 'I>a>b>G>c>O']), 'a', [['', null], ['x', null], ['c', 'c'], ['xb', 'b']], 'a LOOP with a step on its way back');
each(floor(['  v<<<<', '  v   ^', 'I>a>b>G>c>O', '      v', '      e>O'], { G: { done: 'E', esc: 'S' } }), 'a', [['', null], ['c', null], ['e', null], ['ce', 'c']], 'a LOOP with an escalation way');
// an OUTBOX is the end of this line, wherever it sends to
each(floor(['I>a>O', '', 'I>b>O'], { O: { sendTo: 'I2' } }), 'a', [['', null], ['b', null], ['a', 'a']], 'an OUTBOX that sends to another line');
each(floor(['I>a>b']), 'a', [['', null], ['b', 'b']], 'a line that ends at its last step');

/* ---- on a station: what the run itself would find ---- */
{
  const plan = floor(['I>a>b>O', '', 'I>c>F>b>O', '    v', '    d>O']);   // b works on both lines
  const roster = new Map(), rooms = { a: ['computer'], c: ['computer'], d: ['computer'] }, wires = {};
  const props = [{ id: 'b', label: 'Fact check' }, { id: 'b2', role: 'EDITOR' }];
  let held = false;
  const desks = makeLineDesks({
    getPlan: () => { if (held) throw Object.assign(new Error('held'), { held: true }); return plan; }, getStation: () => ({ props }),
    stationFor: agentId => ({ agents: { [agentId]: { id: agentId, room: 'r' } }, rooms: { r: { id: 'r', objects: (rooms[agentId] || []).map((t, i) => ({ instanceId: t + i, objectType: t })) } } }),
    nameOf: id => ({ b: 'Reader' })[id] || '', providerOf: id => wires[id] || 'openrouter',
    access: { agentRoster: roster, executionEnvironment: null, FULL_ACCESS: false, masterBypassOn: () => false }
  });
  const first = plan.lineOfDock.a, second = plan.lineOfDock.c;
  const SAID = 'the Fact check step (READER) has no desk in its room';
  A.eq(desks.missing('a', 'a'), { dock: 'b', step: 'Fact check', who: 'READER' }, 'the step and the agent by the names a person gave them');
  A.eq(desks.blocked(first), SAID, 'a job at its INBOX');
  A.eq(desks.refusal(first), 'The Fact check step (READER) has no desk in its room, so this line cannot run. Nothing was sent. Add the desk, then send it again.', 'by hand: with the way out');
  A.eq([desks.blocked(second), desks.refusal(second), desks.refusal(null)], [null, null, null], 'the line with a FILTER runs, and with no line named one that can run is enough');
  A.eq([desks.ofJob({ runsLine: true, agentId: 'a', dockId: 'a' }).dock, desks.ofJob({ agentId: 'a', dockId: 'a' }), desks.ofJob({ runsLine: true, agentId: 'c', dockId: 'c' })], ['b', null, null], 'a schedule that runs its line, one that does not, and one on the other line');
  let said = null; try { desks.pass(first, 'a', 'a'); } catch (e) { said = e; }
  A.ok(said && said.held === true && said.why === SAID + ', so this line cannot run. Nothing was sent. Add the desk, then send it again', 'a message is held with the reason');
  A.eq([desks.pass(second, 'c', 'c'), desks.pass(null, 'a', 'a')], [second, null], 'a message to the other line, and one that is on no line, pass as they are');
  A.eq([desks.testRefusal('a', 'a', null) !== null, desks.testRefusal('a', 'a', []), desks.testRefusal('a', 'a', [{ dockId: 'a' }]), desks.testRefusal('a', 'a', [{ dockId: 'a' }, { dockId: 'b' }]) !== null], [true, null, null, true],
    'a line test is refused for the steps it runs, never for one it does not');
  // no desk, and none needed
  const free = (what, on, off) => { on(); A.eq(desks.missing('a', 'a'), null, what); off(); A.ok(desks.missing('a', 'a') !== null, what + ', and without it again'); };
  free('an agent on Full Access', () => roster.set('b', { approvalMode: 'full' }), () => roster.delete('b'));
  free('an agent in a sandbox of its own', () => roster.set('b', { executionProfile: 'safe-cell' }), () => roster.delete('b'));
  free('an agent on another computer', () => roster.set('b', { executionProfile: 'remote-ssh' }), () => roster.delete('b'));
  free('an outside agent', () => { wires.b = 'antigravity'; }, () => { delete wires.b; });
  free('a desk', () => { rooms.b = ['computer']; }, () => { rooms.b = ['workbench']; });
  A.eq([desks.ofJob({ runsLine: true, agentId: 'b', dockId: 'b' }).dock, desks.ofJob({ runsLine: true, agentId: 'b', dockId: 'b', provider: 'antigravity' })], ['b', null], 'a schedule that names an outside agent for its first step');
  // the other way round: the agent works in an app of its own, the schedule names a model here (Codex OV16)
  wires.b = 'antigravity'; const here = extra => (desks.ofJob({ runsLine: true, agentId: 'b', dockId: 'b', prompt: 'Check the facts', ...extra }) || {}).dock;
  A.eq([here(), here({ provider: 'openrouter' }), here({ provider: 'openrouter', prompt: '/usage' }), desks.ofJob({ runsLine: true, agentId: 'a', dockId: 'a', provider: 'openrouter' })], [undefined, 'b', undefined, null], 'a model named by the schedule is what its first step runs on, and only that one');
  delete wires.b;
  // a schedule whose first step runs a script or a slash command: no model is asked there, so that step needs no desk. The next one does
  const first1 = extra => desks.ofJob({ runsLine: true, agentId: 'b', dockId: 'b', prompt: 'Check the facts', ...extra }), early = extra => desks.ofJob({ runsLine: true, agentId: 'a', dockId: 'a', prompt: 'Go', ...extra });
  A.eq([first1().dock, first1({ noAgent: true, script: 'x.js' }), first1({ prompt: '/usage' }), first1({ prompt: '/usage', script: 'x.js' }).dock, early({ noAgent: true }).dock], ['b', null, null, 'b', 'b'], 'a first step without a model needs no desk');
  A.eq([(first1({ prompt: '/usage', contextFrom: ['j1'] }) || {}).dock, first1({ prompt: '/usage', contextFrom: [] })], ['b', null], 'a command behind another schedule\'s result is a message to the model');
  // a chat whose messages the line's own channel rules take: the rules answer for the step without a desk, and only to a message meant for them
  let ids = 0, sent = 0;
  const rules = makeTriggerRunner({ plan: () => plan, noDesk: desks.blocked, load: () => ({}), save: () => {}, now: () => 100, newId: () => 'idabcdefg' + (++ids), makeHub: () => ({ onInbound: () => { sent++; } }) });
  A.eq([rules.takesChannel('telegram', first), desks.pass(second, 'c', 'c', line => rules.takesChannel('telegram', line))], [false, second], 'no rule yet');
  const rule = rules.create({ kind: 'channel', lineId: first, config: { channel: 'telegram', conditions: [{ field: 'text', op: 'contains', value: 'order' }] } }).trigger;
  A.eq([rules.takesChannel('telegram', first), rules.takesChannel('signal', first), rules.takesChannel('telegram', second)], [true, false, false], 'a rule takes its own channel on its own line');
  A.eq(desks.pass(first, 'a', 'a', line => rules.takesChannel('telegram', line)), first, 'its messages are left to the rule');
  const message = { lineId: first, channel: 'telegram:7', agentId: 'a', dockId: 'a', senderId: '22', chatId: '11', messageId: '2' };
  A.eq(rules.channelTrigger(Object.assign({ text: 'hello' }, message)), { handled: true }, 'a message that is not for the rule gets no answer, as before');
  A.eq(rules.channelTrigger(Object.assign({ text: 'an order' }, message)), { handled: true, reply: 'This workflow could not start: ' + SAID + '. Add the desk, then send it again.' }, 'one that is for it gets the reason');
  A.eq([sent, rules.view(rule.id).fires, rules.preflight(rules.get(rule.id))], [0, 0, SAID + ', so its line cannot run — add the desk in Build Mode'], 'nothing was started, and the rule itself says why');
  held = true;
  let why = null; try { desks.blocked(first); } catch (e) { why = e.held; }
  A.eq(why, true, 'a floor that cannot be read keeps its own refusal');
}
A.report('line-desks: a line is refused only when no way through it can finish');
