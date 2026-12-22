'use strict';
/* Drive the real WORK controller and COMMS view with explicit, deferred
   responses. The save spy is the only way out of this preview. */
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { station, settle } = require('./helpers/comms-dom');
const { esc } = require('./helpers/frontend-esc');

const context = {
  token: 'attempt-A', instruction: 'Add the numbers', received: '4 and 5',
  produced: '9', files: ['report.csv'], tail: [{ name: 'NOVA' }, { name: 'ORION' }]
};
function rig() {
  const dom = station({ sources: ['frontend/app/improvechat.js', 'frontend/app/workflowimprove.js'] });
  const { ctx, find } = dom;
  ctx.ImproveChat = ctx.window.ImproveChat;
  const Improve = vm.runInContext('WorkflowImprove', ctx);
  const view = {
    key: 'orders', name: 'Weekly <orders>', i: 1, job: { id: 'job-a' }, mode: 'step',
    tasks: ['Read totals', context.instruction, 'Format', 'Check'].map((text, i) => ({ id: 'd' + i, aid: 'a' + i, text }))
  };
  const calls = [], saves = [], warnings = [];
  const commit = {
    capture: (d, i) => ({ before: d.tasks[i].text, index: i }),
    apply: (target, text) => saves.push([target.index, text])
  };
  const ui = {
    esc, name: id => id === 'a1' ? 'MIRA' : id,
    post: (path, body) => new Promise(resolve => calls.push({ path, body: JSON.parse(JSON.stringify(body)), resolve })),
    paint: () => controller.html(view)
  };
  const controller = Improve.create({
    ui, commit, active: d => d === view, canContinue: () => true,
    content: () => view.job ? { r: { runId: 'run-' + view.i }, text: context.produced } : {},
    warn: text => warnings.push(text),
    btn: (a, name) => '<button data-strip="' + a + '">' + name + '</button>'
  });
  function one(cls) {
    const nodes = find(cls);
    assert.equal(nodes.length, 1, cls);
    return nodes[0];
  }
  const click = a => {
    assert.ok(ui.paint().includes('data-strip="' + a + '"'), 'WORK shows ' + a);
    assert.ok(controller.click(a, view));
  };
  function send(text) {
    const input = one('ic-input');
    input.value = text;
    input.dispatch('input');
    one('ic-send').click();
  }
  async function answer(op, j, status = 200, index = calls.length - 1) {
    const call = calls[index];
    assert.equal(call?.path, '/api/routing/improve');
    assert.equal(call.body.op, op);
    call.resolve({ status, j: { ok: status === 200, ...j } });
    await settle();
    return call.body;
  }
  async function open(ctx = context) {
    assert.ok(controller.click('improve', view));
    return answer('context', ctx);
  }
  return { ...dom, controller, view, saves, warnings, calls, one, click, send, answer, open, html: ui.paint };
}

(async () => {
  process.exitCode = 1;   // until the last line: a step that waits for ever would let node exit quietly
  // Proposals and cold tests never write. Continue requires review and
  // chains the server's exact approval, even after a later step fails.
  {
    const r = rig();
    r.input.value = 'Ordinary draft';
    const source = await r.open();
    assert.deepEqual(source, { op: 'context', agentId: 'a1', line: 'orders', jobId: 'job-a', dockId: 'd1', runId: 'run-1' });
    assert.equal(r.one('ic-label').textContent, 'Coaching · Weekly <orders> (Step 2)');
    assert.deepEqual(r.find('ic-value').map(el => el.textContent), ['Add the numbers', '4 and 5', '9', 'report.csv']);
    r.send('Show the arithmetic');
    assert.ok(r.one('ic-send').disabled);
    await r.answer('coach', { error: 'Retry the reply' }, 503);
    assert.equal(r.one('ic-input').value, 'Show the arithmetic');
    assert.equal(r.find('ic-text').length, 0);
    assert.equal(r.one('ic-status').textContent, 'Retry the reply');
    r.one('ic-send').click();
    const sent = await r.answer('coach', { out: '4 + 5 = 9' });
    assert.deepEqual(sent.messages, [{ role: 'user', text: 'Show the arithmetic' }]);
    assert.equal(sent.token, context.token);
    r.one('improve-back').click();
    assert.equal(r.input.value, 'Ordinary draft');
    r.click('ref-chat');
    assert.deepEqual(r.find('ic-text').map(el => el.textContent), ['Show the arithmetic', '4 + 5 = 9']);
    r.one('ic-use').click();
    r.one('ic-use').click();
    assert.equal(r.calls.length, 4);
    const proposed = await r.answer('propose', { out: 'Show <each> sum' });
    assert.deepEqual(proposed.messages, [...sent.messages, { role: 'assistant', text: '4 + 5 = 9' }]);
    assert.equal(r.find('improve-chat').length, 0);
    assert.match(r.html(), /Add the numbers[\s\S]*Show &lt;each&gt; sum/);
    assert.doesNotMatch(r.html(), /ref-tail/);
    r.click('ref-try');
    const cold = await r.answer('cold', { name: 'MIRA', out: 'Fresh sum', approval: 'proof-0' });
    assert.deepEqual(cold, { ...source, op: 'cold', token: context.token, instruction: 'Show <each> sum' });
    assert.match(r.html(), /Fresh sum/);
    r.click('ref-tail');
    assert.equal(r.calls.length, 5);
    assert.match(r.html(), /NOVA[\s\S]*ORION/);
    r.click('ref-next');
    const hop = await r.answer('next', { name: 'NOVA', out: 'Formatted', approval: 'proof-1' });
    assert.deepEqual([hop.index, hop.previous, hop.approval], [1, 'Fresh sum', 'proof-0']);
    const last = await r.answer('next', { error: 'Retry the check' }, 503);
    assert.deepEqual([last.index, last.previous, last.approval], [2, 'Formatted', 'proof-1']);
    assert.match(r.html(), /Retry the check/);
    r.click('ref-next');
    assert.deepEqual(await r.answer('next', { name: 'ORION', out: 'Checked' }), last);
    assert.match(r.html(), /Formatted[\s\S]*Checked/);
    r.click('ref-back');
    await r.open();
    assert.equal(r.find('ic-text').length, 2);
    assert.equal(r.saves.length, 0);
    assert.equal(r.view.tasks[1].text, context.instruction);
    r.click('ref-save');
    assert.deepEqual(r.saves, [[1, 'Show <each> sum']]);
    r.controller.forget(r.view, 1);
    await r.open();
    assert.equal(r.find('ic-text').length, 0);
    assert.doesNotMatch(r.html(), /ref-save/);
  }

  // Closing a loading review and a rejected context must both return
  // control to the strip. A late response cannot open or replace COMMS.
  {
    const r = rig();
    r.controller.click('improve', r.view);
    r.click('ref-back');
    r.controller.click('improve', r.view);
    await r.answer('context', { error: 'Choose a saved attempt.' }, 409);
    assert.deepEqual(r.warnings, ['Choose a saved attempt.']);
    assert.ok(!r.controller.isActive());
    assert.equal(r.html(), '');
    await r.open({ ...context, token: 'attempt-B', received: 'Current' });
    await r.answer('context', context, 200, 0);
    assert.equal(r.find('ic-value')[1].textContent, 'Current');
    r.click('ref-back');
    assert.equal(r.find('improve-chat').length, 0);
  }

  // A new draft is text only. Its first step has no source token.
  {
    const r = rig();
    Object.assign(r.view, { job: null, i: 0, dirty: true });
    r.controller.click('step-try', r.view);
    assert.equal(r.calls.length, 0);
    r.click('ref-try');
    const attempt = await r.answer('try', { out: 'Draft preview' });
    assert.deepEqual(attempt, { op: 'try', agentId: 'a0', instruction: 'Read totals' });
    assert.match(r.html(), /Draft preview/);
    assert.doesNotMatch(r.html(), /ref-save|ref-tail|ref-chat/);
  }

  // A new coaching turn invalidates a pending continuation review.
  {
    const r = rig();
    await r.open();
    r.click('ref-try');
    await r.answer('try', { name: 'MIRA', out: 'Old preview', approval: 'old' });
    r.click('ref-tail');
    if (r.find('improve-chat').length) {
      r.send('Change direction');
      await r.answer('coach', { out: 'A new approach' });
      assert.doesNotMatch(r.html(), /ref-next|Old preview/);
      assert.match(r.html(), /ref-try/);
    } else {
      assert.match(r.html(), /ref-next/);
    }
  }
  // A paid request may finish after leaving WORK. Only a session for the
  // very same source may recover the result, and a new reply invalidates
  // the old proposal even if the old session submitted that turn.
  {
    const r = rig();
    await r.open();
    r.send('All items');
    await r.answer('coach', { out: 'Include every item' });
    r.one('ic-use').click();
    const first = r.calls.length - 1;
    r.click('ref-back');
    await r.open();
    await r.answer('propose', { out: 'Include all items' }, 200, first);
    assert.match(r.html(), /Include all items/);
    assert.match(r.html(), /ref-save/);
    assert.equal(r.calls.filter(c => c.body.op === 'propose').length, 1);

    if (!r.find('improve-chat').length) r.click('ref-chat');
    r.send('Only the first item');
    const correction = r.calls.length - 1;
    r.click('ref-back');
    await r.open();
    assert.doesNotMatch(r.html(), /ref-save/);
    await r.answer('coach', { out: 'Only one item then' }, 200, correction);
    assert.equal(r.find('ic-text').at(-1).textContent, 'Only one item then');
    assert.doesNotMatch(r.html(), /ref-save|Include all items/);
    assert.equal(r.saves.length, 0);

    r.one('ic-use').click();
    r.click('ref-back');
    await r.answer('propose', { out: 'Keep just the first item' });
    assert.equal(r.find('improve-chat').length, 0);
    assert.equal(r.html(), '');
    await r.open();
    assert.match(r.html(), /Keep just the first item/);
    assert.equal(r.calls.filter(c => c.body.op === 'propose').length, 2);
    r.click('ref-save');
    assert.deepEqual(r.saves, [[1, 'Keep just the first item']]);
  }

  // Editing an instruction must retire the active comparison, preserve older
  // tests and pin follow-up feedback to the selected version.
  {
    const r=rig();
    await r.open();
    r.send('Group by ticket');
    await r.answer('coach',{out:'By ticket.'});
    r.one('ic-use').click();
    await r.answer('propose',{out:'Keep every ticket.'});
    r.controller.edit('Keep IDs verbatim.');
    r.click('ref-try');
    assert.equal((await r.answer('cold',{out:'T15',approval:'first'})).instruction,'Keep IDs verbatim.');
    r.click('ref-instruction');
    r.controller.edit('List ticket numbers.');
    assert.doesNotMatch(r.html(),/ref-tail/);
    r.click('ref-try');
    await r.answer('cold',{out:'15',approval:'second'});
    r.click('ref-version-0');
    assert.match(r.html(),/T15/);
    r.click('ref-chat');
    for(const msg of ['Why this format?', 'Keep it.']){
      r.send(msg);
      const b=await r.answer('coach',{out:'Preserved'});
      assert.equal(b.tested,'T15');
      assert.equal(b.instruction,'Keep IDs verbatim.');
    }
    assert.equal(r.saves.length,0);
  }
  // A reply that ended early is shown with the reason beside it: tests, next steps, coaching and proposals (0.17 review D2).
  {
    const cut='This reply was cut short: it reached its length limit. Ask for a shorter answer.';
    const said=r=>(r.html().match(/role="alert">([^<]*)</)||[])[1];
    const r=rig();
    await r.open();
    r.click('ref-try');
    await r.answer('try',{name:'MIRA',out:'Half',approval:'one',cut});
    assert.match(r.html(),/Half/);assert.equal(said(r),cut);
    r.click('ref-tail');assert.equal(said(r),cut,'the half answer that would go on says so too');
    r.click('ref-next');
    await r.answer('next',{name:'NOVA',out:'Half of the next',approval:'two',cut});
    assert.equal(r.calls.filter(c=>c.body.op==='next').length,1,'the step after a half answer waits for the person');
    assert.match(r.html(),/Half of the next/);assert.equal(said(r),cut);
    r.click('ref-tail');r.click('ref-next');
    assert.equal((await r.answer('next',{name:'ORION',out:'Whole',approval:'three'})).previous,'Half of the next');
    r.click('ref-chat');
    r.send('Shorter');
    await r.answer('coach',{out:'Half a reply',cut});
    assert.equal(r.one('ic-status').textContent,cut);
    r.one('ic-use').click();
    await r.answer('propose',{out:'Add them and',cut});
    assert.equal(said(r),cut,'a proposal that was cut says so before it is saved');
    r.controller.edit('Add them and list them.');
    assert.equal(said(r),undefined,'not once the person has written their own');
    r.click('ref-try');
    await r.answer('cold',{name:'MIRA',out:'Whole',approval:'four'});
    assert.equal(said(r),undefined);
  }
  // Stop after the first call was dispatched. Late completion cannot start a
  // second paid call, populate the draft or produce a job.
  {
    const dom=station({sources:['frontend/app/workflowrehearsal.js']});
    const factory=vm.runInContext('WorkflowRehearsal',dom.ctx);
    const roster=[{id:'agent',provider:'antigravity',model:'external'},{id:'writer',provider:'custom',model:'text'},{id:'helper'}];
    dom.ctx.SK={providers:{registry:require('../frontend/app/provider-registry')}};
    const refusals=[], charged=[];
    const mixed=factory.create({ui:{crew:()=>roster,post:(_,b)=>charged.push(b)},
      active:()=>true,paint(){},warn:msg=>refusals.push(msg)});
    const steps=[{aid:'writer',text:'First'},{aid:'helper',text:'Second'}];
    await mixed.run({tasks:steps},'Inbox',1);
    assert.equal(charged.length,0,'preflight the entire requested range before spending on the first step');
    assert.match(refusals[0],/Antigravity/);
    assert.equal(mixed.limit(steps.slice(0,1)),'','a later external agent does not block a shorter test');
    assert.match(mixed.limit([{agentId:'agent'}]),/Antigravity/,'a recorded downstream route has the same limit');
    roster[2].model='text';roster[2].provider='custom';
    assert.equal(mixed.limit(steps),'','read the live roster again after a provider change');
    const sent=[];
    const engine=factory.create({ui:{post:(_,b,signal)=>new Promise(resolve=>sent.push({b,resolve,signal}))},
      active:()=>true,paint(){},warn:assert.fail});
    const d={tasks:[{aid:'a',text:'First'},{aid:'b',text:'Second'},{aid:'',text:''}]};
    const pending=engine.run(d,'Inbox',1);
    assert.equal(sent[0].b.plan.length,2);
    assert.equal(sent[0].signal.aborted,false);
    engine.cancel();
    assert.equal(sent[0].signal.aborted,true,'Stop ends the call itself: the step can be tested again at once');
    sent[0].resolve({status:200,j:{ok:true,out:'Old answer',receipt:'r'}});
    await pending;
    assert.equal(sent.length,1);
    assert.equal(engine.sample(d),undefined);
    const current=engine.run(d,'New Inbox',1);
    sent[1].resolve({status:200,j:{ok:true,out:'Reply',receipt:'r',pass:'proof'}});
    await settle();
    assert.equal(sent[2].b.received,'Reply');
    assert.equal(sent[2].b.pass,'proof');
    sent[2].resolve({status:200,j:{ok:true,out:'Last',receipt:'x'}});
    await current;
    assert.equal(engine.sample(d).body.inbox,'New Inbox');
    assert.equal(d.job,undefined);
    // Half an answer is not handed to the next step unasked. What came is kept, with the reason.
    const pair={tasks:d.tasks.slice(0,2)};
    const half=engine.run(pair,'Third Inbox',1);
    sent[3].resolve({status:200,j:{ok:true,out:'Half',cut:'cut short',receipt:'h',pass:'half'}});
    await half;
    assert.equal(sent.length,4);assert.equal(pair.i,0);
    assert.deepEqual([pair.rehearsal.length,pair.rehearsal[0].out,pair.rehearsal[0].cut],[1,'Half','cut short']);
    const rest=engine.run(pair,'Third Inbox',1,1);
    assert.equal(sent[4].b.received,'Half','the person can go on from it');
    sent[4].resolve({status:200,j:{ok:true,out:'Rest',receipt:'y'}});
    await rest;
    engine.reset(d);
    assert.equal(engine.sample(d),undefined);
  }
  console.log('workflow-improve.test: OK'); process.exitCode = 0;
})().catch(error => { console.error(error); process.exitCode = 1; });
