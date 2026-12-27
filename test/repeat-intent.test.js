'use strict';
const assert = require('node:assert/strict');
const intent = require('../frontend/app/repeatintent');
const Repeat = require('../frontend/app/repeatwork');
const { fixture } = require('../dev/seed-living-repeat');
const { run, save, rooms } = fixture();
const ws = save.doc.workstreams.find(w => w.id === run.streamId);
const last = ws.history[1];
const words = 'I want you to do this every time I get a new client.';
const fresh = () => JSON.parse(JSON.stringify(ws));
const source = intent.sourceOf(ws);
assert.equal(source.text, last.content);
for (const [query, kind] of [
  [words, 'client'], ['Do that for every new client!', 'client'], ['Use this style for each new project', 'project'],
  ['Can you repeat this whenever we receive a new order?', 'order'], ['I’d like you to do this every time.', 'brief'],
  ['Turn your last reply into a workflow.', 'brief'], ['Please make that a reusable workflow', 'brief'],
  ['Do the same thing each time we sign a client', 'client'], ['Do this for every customer', 'customer']
]) assert.equal(intent.recognize(query)?.kind, kind, query);
for (const query of [
  'What would happen if you did this every time?', 'Can you explain how workflows work?', 'Do this every Monday.',
  'Do this once', 'Do this every morning', 'Do this every time I say no', 'Do this for every new client, but wait for approval',
  'Always speak in Spanish', 'I do not want you to do this every time', 'Repeat this every 2 weeks',
  '/queue do this every time', 'Here is a note.\nDo this every time.', '"Do this for every client"', 'Repeat this.'
]) assert.equal(intent.recognize(query), null, query);

for (const patch of [{ conversationMode: 'group' }, { worker: true }, { automation: true }, { parentStreamId: 'parent' },
  { historyRef: {} }, { archived: true }, { history: [] }]) assert.equal(intent.sourceOf({ ...ws, ...patch }), null);
for (const patch of [{ role: 'user' }, { stopped: true }, { error: true }, { truncated: true }, { foreign: true },
  { role: 'tool' }, { tool_calls: [{}] }, { sourceRunId: '' }, { agentId: 'kai' }, { streamId: 'unrelated' },
  { sys: true }, { dispatchState: 'pending' }, { content: '  ' }, { content: '[steering] private note' }]) {
  const withOlderSuccess = { ...ws, history: [...ws.history, { ...last, ...patch }] };
  assert.equal(intent.sourceOf(withOlderSuccess), null, JSON.stringify(patch));
}
const steered = { ...ws, history: [{ ...last, content: 'Opening\n[steering] private note\nFinal design' }] };
assert.equal(intent.sourceOf(steered).text, 'Final design');
for (const patch of [{ clarifying: true }, { delegatedBy: 'nova' }, { surface: 'autonomous' }, { ownerDirective: false }, { ownerDirective: undefined }, { runId: 'guest' },
  { completionEvidence: { contract: {}, completionVerdict: 'incomplete' } }]) {
  assert.equal(Repeat.chatResult({ ...run, ...patch }, source, true), null);
}
const result = Repeat.chatResult(run, source, true);
const d = Repeat.draft(result, rooms.r3, intent.recognize(words));
assert.equal(d.name, 'Client waitlists');
assert.match(d.brief, /each new client brief/);
assert.equal(d.agentId, 'luna');
assert.equal(d.example, run.deliveryText);
assert.ok(!Repeat.instructions(d).includes(words), 'a request to repeat is never a standing instruction to schedule work');

function harness() {
  let resolve;
  const state = { pending: false, shown: false, errors: [], opened: [], reads: [], value: words,
    context: { ws: fresh(), focus: 1 } };
  const view = {
    value: () => state.value,
    show: () => { state.shown = true; state.pending = false; },
    hide: () => { state.shown = false; },
    busy: v => { state.pending = v; },
    error: msg => state.errors.push(msg)
  };
  const control = intent.controller(view, () => state.context, src => {
    state.reads.push(src);
    return new Promise(done => { resolve = done; });
  }, (row, request) => { state.opened.push({ row, request }); return true; });
  return { state, control, finish: row => resolve(row) };
}
async function check() {
  // The real open-time read holds its promise after it resolves. Exercise the
  // actual composer guard before, during and after reconciliation, including an outage.
  {
    const vm = require('node:vm'), rig = require('./helpers/seal-rig'), tree = rig.tree('frontend/app');
    const chat = tree.chat, start = chat.indexOf('RepeatIntent.bind(input,');
    assert.ok(start > 0);
    const hookup = chat.slice(start, chat.indexOf('});', start) + 3);
    for (const ok of [true, false]) {
      const tp = { fetch: async () => ({ ok, status: ok ? 200 : 503, json: async () => ({ turns: fresh().history }) }) };
      const pg = rig.page({ tree, tp, init: { workstreams: [fresh()], activeId: ws.id, generalId: ws.id } });
      let guard;
      Object.assign(pg.ctx, { input: {}, RepeatIntent: { bind: (_, fn) => { guard = fn; } },
        focusVersion: 1, pendingAtts: [], queued: new Map(), activeChoiceRows: new Set(), askWaiting: () => false, skillBeatBusy: () => false });
      vm.runInContext(hookup, pg.ctx);
      const read = pg.load(ws.id);
      assert.equal(guard(), null);
      await read;
      assert.equal(!!guard(), ok);
      if (ok) {
        assert.equal(intent.sourceOf(guard().ws).runId, run.runId);
        pg.ctx.pendingAtts.push({});
        assert.equal(guard(), null);
      }
    }
  }
  {
    const { control, state, finish } = harness();
    control.input();
    assert.ok(state.shown);
    assert.equal(state.reads.length, 0, 'typing is local');
    const a = control.review();
    await control.review();
    assert.equal(state.reads.length, 1, 'a double click reads one run');
    assert.deepEqual(state.reads[0], source);
    finish(result);
    await a;
    assert.deepEqual(state.opened, [{ row: result, request: { kind: 'client' } }]);
    assert.equal(state.value, words, 'review leaves the draft alone');
    assert.ok(!state.shown);
  }
  for (const stale of [
    s => { s.context.ws = fresh(); },
    s => { s.context.focus += 2; }, // A → B → A
    s => { s.context.ws.history[1].content = 'replacement'; },
    s => { s.context.ws.history[1].sourceRunId = 'other'; },
    s => { s.context.ws.projectRoot = 'other'; },
    s => { s.context.ws.history.push({ role: 'user', content: 'new message' }); },
    s => { s.context = null; }, // consent/attachment/queue/active run
    s => { s.value = ''; }, // ordinary send finished while reading the run
    s => { s.value = 'do that for each new order'; },
    (s, c) => c.dismiss(),
    (s, c) => c.clear()
  ]) {
    const { control, state, finish } = harness();
    control.input();
    const pending = control.review();
    stale(state, control);
    finish(result);
    await pending;
    assert.ok(!state.shown && !state.opened.length && !state.errors.length);
  }
  {
    const { state, control, finish } = harness();
    control.input(); control.dismiss(); control.input();
    assert.ok(!state.shown);
    state.context.focus += 2; control.input();
    assert.ok(state.shown, 'a dismissal belongs to one visit and draft');
    control.dismiss(); state.value = 'Do this for every project'; control.input();
    assert.ok(state.shown, 'a different request can be reviewed');
    state.value = ''; control.input();
    state.value = words; control.input();
    const pending = control.review();
    finish(null); await pending;
    assert.ok(state.errors.length === 1 && !state.opened.length && !state.pending);
  }
  require('./_assert').report('repeat-intent · local suggestion, source ownership, draft preservation and stale actions');
}
check().catch(e => { console.error(e); process.exitCode = 1; });
