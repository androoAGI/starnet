'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.events={};this.value='';const set=new Set();this.classList={add:c=>set.add(c),contains:c=>set.has(c),toggle:(c,on)=>{if(on===undefined?!set.has(c):on)set.add(c);else set.delete(c);}};}
  appendChild(child){child.parent=this;this.children.push(child);return child;}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
  setAttribute(k,v){this.attrs[k]=v;} addEventListener(k,v){this.events[k]=v;} focus(){}
  set innerHTML(v){throw Error('User content must not enter innerHTML');}
}
(async()=>{
  const ctx={TaskIntent:require('../frontend/app/fork.js').TaskIntent,document:{createElement:t=>new Element(t)},module:{exports:{}}};vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(require.resolve('../frontend/app/taskconversation.js'),'utf8'),ctx);
  const root=new Element('root'),sent=[];let accept=false;
  const {card,input}=ctx.module.exports.TaskConversation.mount(root,{asker:'NOVA',question:'Walk me through the last update.',options:['A Google Doc','Slack'],reason:'So the report matches how you work.',context:{facts:[{dimension:'sources',text:'Read Slack',quote:'<script>untrusted words</script>'}],assumptions:['One client'],unknowns:['Timing']}},async t=>{sent.push(t);return accept;});
  const all=()=>{const nodes=[];const visit=n=>{nodes.push(n);n.children.forEach(visit);};visit(card);return nodes;};
  const button=text=>all().find(n=>n.tag==='button'&&n.textContent===text);
  const shortcut=option=>all().find(n=>n.tag==='button'&&n._option===option);
  // who asks, then the question; the answer keys, box and send key come before the folded reason/understanding
  assert.equal(card.children[0].textContent,'NOVA ASKS','the caption names who asks');
  assert.equal(card.children[1].textContent,'Walk me through the last update.');
  const order=card.children.map(n=>n.className);
  assert.ok(order.indexOf('tc-actions')<order.indexOf('tc-why')&&order.indexOf('tc-actions')<order.indexOf('tc-understanding'),'the answer comes before the folds: '+order.join(' '));
  const hintAt=order.indexOf('tc-hint');assert.ok(hintAt===order.indexOf('tc-shortcuts')+1&&card.children[hintAt].textContent==='Tap one to add it to your answer below, then edit and send.','one plain line, UNDER the keys it explains');
  assert.equal(order.filter(c=>c==='tc-hint').length,1,'one hint line (the keyboard tip lives in the placeholder)');assert.match(input.placeholder,/Enter sends · Shift \+ Enter adds a line/,'the placeholder names the keys the box has (Enter sends, like the COMMS composer)');
  // Enter sends from the box (the same keys as the COMMS composer); Shift + Enter does not
  {const probe=ctx.module.exports.TaskConversation.mount(new Element('root'),{question:'q'},async()=>true);let prevented=false;
   probe.input.value='x';probe.input.events.keydown({key:'Enter',shiftKey:true,isComposing:false,preventDefault(){prevented=true;}});assert.equal(prevented,false,'Shift + Enter keeps the newline');
   probe.input.events.keydown({key:'Enter',shiftKey:false,isComposing:false,preventDefault(){prevented=true;}});assert.equal(prevented,true,'Enter sends');}
  assert.ok(all().some(n=>n.tag==='summary'&&n.textContent==='Why NOVA is asking'),'the reason fold names who asks, like every other card');
  assert.equal(button('Send answer').disabled,true);
  // Native maxlength would hide the excess on paste. Check direct, programmatic and delegated answers.
  assert.equal(input.maxLength,undefined);
  const full='x'.repeat(3987)+' Do not send.';
  // The COMMS composer answers a single live question, including choice cards. An
  // oversized answer must not clear the composer, overwrite the card or queue a new run.
  {
    const chat=fs.readFileSync(require.resolve('../frontend/app/chat.js'),'utf8');
    const {fnBody}=require('./_fnbody.js');
    const answers=[],notes=[],draft={value:full+'!'};
    const c={TaskIntent:ctx.TaskIntent,focusVersion:1,input:draft,pendingAtts:[],activeWs:{id:'ws'},
      isBusy:()=>true,pendingAskFor:()=>true,composerContextIssue:()=>null,recordSent(){},closeSlash(){},autoGrowInput(){},
      localLine:t=>notes.push(t),answerPendingAsk:async (_ws,text)=>{answers.push(text);return true;}};
    vm.runInNewContext(fnBody(chat,'async function submitComposer(')+'\n'+fnBody(chat,'function sendOrQueue('),c);
    await c.submitComposer();
    assert.equal(draft.value,full+'!');assert.match(notes[0],/4,000/);
    assert.equal(c.sendOrQueue(draft.value).ok,false);assert.deepEqual(answers,[]);
    draft.value=full;await c.submitComposer();assert.equal(draft.value,'');assert.deepEqual(answers,[full]);
    // A restored question is no longer a live waiter. The same limit applies before sending or queuing.
    const started=[], restored={streamId:'ws'};
    Object.assign(c,{pendingTaskQuestion:restored,isBusy:()=>false,pendingAskFor:()=>false,queued:new Map(),
      send:text=>started.push(text),takeAttachments:()=>[]});
    draft.value=full+'!';c.pendingAtts=[{status:'uploading'}];await c.submitComposer();
    assert.equal(draft.value,full+'!');assert.equal(c.pendingAtts.length,1);assert.equal(c.pendingTaskQuestion,restored);
    assert.match(notes.at(-1),/4,000/);assert.equal(c.sendOrQueue(draft.value).state,'answerTooLong');assert.deepEqual(started,[]);
    c.pendingAtts=[];draft.value=full;await c.submitComposer();assert.deepEqual(started,[full]);
    c.activeWs={id:'other'};draft.value=full+'!';await c.submitComposer();
    assert.deepEqual(started,[full,full+'!'],'a different chat can send a long directive');
  }
  input.value=full+'!';input.events.input();
  const feedback=all().find(n=>n.className==='tc-feedback');
  assert.match(feedback.textContent,/4,000/);
  assert.equal(await button('Send answer').onclick(),false);
  assert.equal(input.value,full+'!');assert.equal(sent.length,0);
  input.value=full;input.events.input();
  assert.equal(await button('Use your judgment').onclick(),false);
  assert.equal(input.value,full);assert.equal(sent.length,0);
  const probe=ctx.module.exports.TaskConversation.mount(new Element('root'),{question:'q'},async t=>{assert.equal(t,full);return true;});
  assert.equal(await probe.submit(full+'!'),false);assert.equal(probe.input.value,full+'!');
  assert.equal(await probe.submit(full),true);assert.equal(probe.isDone(),true);
  // a starting point toggles: in (✓), out again, never a duplicate; typed text is kept
  input.value='I read Slack.';input.events.input();shortcut('A Google Doc').onclick();
  assert.equal(input.value,'I read Slack.\nA Google Doc');assert.equal(sent.length,0,'shortcuts do not auto-send or replace typed context');
  assert.equal(shortcut('A Google Doc').textContent,'✓ A Google Doc');assert.equal(shortcut('A Google Doc').attrs['aria-pressed'],'true');
  shortcut('A Google Doc').onclick();
  assert.equal(input.value,'I read Slack.','a second tap takes it out again');assert.equal(shortcut('A Google Doc').textContent,'A Google Doc');
  shortcut('A Google Doc').onclick();
  assert.equal(input.value.split('\n').filter(l=>l==='A Google Doc').length,1,'never added twice');
  input.value='I read Slack.\nA Google Doc\nSlack';input.events.input();
  assert.equal(shortcut('Slack').attrs['aria-pressed'],'true','typing a starting point shows it as in the answer');
  input.value='I read Slack.\nA Google Doc';input.events.input();
  await button('Send answer').onclick();assert.equal(input.value,'I read Slack.\nA Google Doc','failed send preserves text');
  assert.equal(button('Send answer').disabled,false);
  accept=true;await button('Use your judgment').onclick();
  assert.match(sent.at(-1),/^I read Slack[\s\S]*Use your judgment for the remaining choices\.$/);
  assert.equal(card.attrs['aria-label'],'Shared task context');
  assert.ok(all().some(n=>n.tag==='details'&&n.className==='tc-receipt'&&/^You answered: /.test(n.children[0].textContent)),'answered card folds into a readable receipt');
  assert.ok(all().some(n=>n.tag==='blockquote'&&n.textContent.includes('<script>')),'quoted evidence stays literal text');
  // settled somewhere else (the phone, a timeout): the card says so and stops taking input
  const other=ctx.module.exports.TaskConversation.mount(new Element('root'),{asker:'NOVA',question:'q',options:['A']},async()=>true);
  assert.equal(other.settle('Answered from your phone'),true);assert.equal(other.isDone(),true);
  const left=(n)=>{const out=[];const v=x=>{out.push(x);x.children.forEach(v);};v(n);return out;};
  assert.ok(!left(other.card).some(n=>n.tag==='textarea'||n.className==='tc-actions'),'its box and keys are gone');
  assert.ok(left(other.card).some(n=>n.className==='tc-feedback'&&n.textContent==='Answered from your phone'),'it says what happened');
  assert.equal(other.settle('again'),false,'settles once');
  // with no asker the caption keeps its old words
  const plain=ctx.module.exports.TaskConversation.mount(new Element('root'),{question:'q'},async()=>true);
  assert.equal(plain.card.children[0].textContent,'LET’S SHAPE THIS');
  console.log('task-conversation-ui: asker caption, answer-first order, toggling starting points, full text, failed-send retry, delegation and folded receipt passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
