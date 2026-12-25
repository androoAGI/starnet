'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const text=fs.readFileSync('frontend/app/stationui.js','utf8');
const {money}=require('../frontend/js/util.js');
const code=text.slice(text.indexOf('  const BG_KEYS ='),text.indexOf('  // MODELS panel'));
const AutonomyStore={keepReading:(el,read)=>read(true)};   // the first read; that it asks again: test/settings-asks-again.test.js
let EasyUsage;const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
 for(const mode of ['healthy','unknown','failed','malformed']){
  const nodes=new Map(); const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',style:{},classList:{toggle(){}},addEventListener(k,fn){this[k]=fn;}});return nodes.get(id);};
  let resolve, reject, posts=0;
  const ready=new Promise((a,b)=>{resolve=a;reject=b});
  const caps={perRun:1,perAgent:2,perDay:3,global:4};
  const status={caps,saved:caps,envDefaults:caps,spentToday:0.5,lifetime:1,runs:2,accounting:{complete:true,durable:true}};
  if(mode==='unknown'){status.accounting.complete=false;status.spentToday=status.lifetime=null;}
  vm.runInNewContext(code+';wireBudget(body)',{sectionsOf:()=>({}),AutonomyStore,U:{money,bus:{on(){},off(){}}},body:{querySelector:node},Harness:{api:{get:()=>ready,post:async()=>{posts++;return {ok:true,j:status};}}},fmtUsd:n=>'$'+n,sfx(){},document:{}});
  assert.equal(node('#bg-save').disabled,true);node('#bg-save').click();assert.equal(posts,0);
  if(mode==='failed')reject(new Error('offline'));else resolve(mode==='malformed'?{}:status);
  await tick();
  assert.equal(node('#bg-save').disabled,mode==='failed'||mode==='malformed');
  if(mode==='unknown'){assert.match(node('#budget-spend').textContent,/unavailable/);assert.doesNotMatch(node('#budget-spend').textContent,/Restore the ledger/);assert.equal(node('#bg-perDay').value,'3');node('#bg-perRun').value='9';node('#bg-save').click();await tick();assert.equal(posts,1);assert.match(node('#budget-msg').textContent,/saved/);}
 }
 console.log('budget display: loading, unavailable totals, preserved caps, failed and malformed reads PASS');
 // ---- a harness with real-ish nodes: rows the panel builds, every POST body captured ----
 const harness=(status,reply,postOk)=>{
  const mkNode=tag=>{const n={tag,children:[],attrs:{},dataset:{},style:{},classList:{toggle(){}},value:'',_t:'',
   get textContent(){return this._t+this.children.map(c=>c.textContent).join('');},set textContent(v){this._t=String(v);this.children=[];},
   appendChild(c){this.children.push(c);return c;},setAttribute(k,v){this.attrs[k]=String(v);},addEventListener(k,fn){this[k]=fn;},focus(){}};return n;};
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,mkNode(id));return nodes.get(id);};
  const posts=[],gets=[];
  vm.runInNewContext(code+';wireBudget(body)',{sectionsOf:()=>({}),AutonomyStore,U:{money,bus:{on(){},off(){}}},body:{querySelector:node},Harness:{api:{get:async(u)=>{gets.push(u);return typeof status==='function'?status():status;},post:async(u,b)=>{posts.push([u,JSON.parse(JSON.stringify(b))]);return {ok:postOk?postOk(u,b):true,j:reply?reply(u,b):status};}}},
   QuerySpine:{refresh:async k=>{harness.reread.push(k);}},fmtUsd:n=>'$'+n,sfx(){},esc:String,EasyUsage,present:[{id:'nova',name:'NOVA'}],document:{createElement:mkNode,createTextNode:t=>({textContent:String(t)})}});
  return {node,posts,gets};
 };
 harness.reread=[];
 // Withheld console codes and declined prompts need different next steps.
 {
  const words=vm.runInNewContext(code+';budgetDeskWords');
  const refused=deskConfirm=>words({code:'desk_confirm_required',j:{deskConfirm,error:'Use an interactive terminal.'}},'limits not saved');
  assert.match(refused({mode:'page',codeWhere:''}),/limits not saved.*interactive terminal/);
  assert.match(refused({mode:'page',codeWhere:'station-console'}),/nothing changed/);
  assert.match(refused({mode:'desktop'}),/nothing changed/);
 }
 // ---- SPEND-3: SAVE posts only what the Commander changed; typing the default back into a saved limit clears it ----
 {
  const envDefaults={perRun:0,perAgent:0,perDay:25,global:0};
  const st={caps:{...envDefaults},saved:{},envDefaults,spentToday:0,lifetime:0,runs:0,accounting:{complete:true,durable:true}};
  const {node,posts}=harness(st);await tick();
  node('#bg-save').click();await tick();
  assert.equal(posts.length,0,'an untouched form posts nothing (the shipped day rail stays soft)');assert.match(node('#budget-msg').textContent,/no changes/);
  node('#bg-perDay').value='25.0';node('#bg-global').value='';node('#bg-save').click();await tick();
  assert.equal(posts.length,0,'a retyped identical value or a blank over a painted 0 is not a change');
  node('#bg-perRun').value='2';node('#bg-save').click();await tick();
  assert.deepEqual(posts[0],['/api/budget/caps',{perRun:2}],'only the edited key is posted — no perDay');
  const savedDay={caps:{...envDefaults,perDay:50},saved:{perDay:50},envDefaults,spentToday:0,lifetime:0,runs:0,accounting:{complete:true,durable:true}};
  const h2=harness(savedDay);await tick();
  h2.node('#bg-perDay').value='25';h2.node('#bg-save').click();await tick();
  assert.deepEqual(h2.posts[0],['/api/budget/caps',{perDay:null}],'typing the default back into a saved limit clears the override');
  h2.node('#bg-perDay').value='30';h2.node('#bg-save').click();await tick();
  assert.deepEqual(h2.posts[1],['/api/budget/caps',{perDay:30}],'a real new value is saved');
 }
 // ---- what is no number is never "no limit"; a decimal comma is a decimal point; "1,000" could be either, so it is not guessed (12-24) ----
 {
  const envDefaults={perRun:0,perAgent:0,perDay:25,global:0},caps={...envDefaults,perRun:2};
  const {node,posts}=harness({caps,saved:{perRun:2},envDefaults,spentToday:0,lifetime:0,runs:0,accounting:{complete:true,durable:true}});await tick();
  const f=node('#bg-perRun');node('#bg-perDay').value='30';
  for(const odd of ['5-10','1e','1e400','1,000','1.000,50','two']){f.value=odd;node('#bg-save').click();await tick();
   assert.equal(posts.length,0,odd+': nothing is saved, the good field neither');assert.match(node('#budget-msg').textContent,/^PER RUN: that is not a number .*Nothing was saved/,odd);}
  f.value='-5';node('#bg-save').click();await tick();assert.equal(posts.length,0);assert.match(node('#budget-msg').textContent,/^PER RUN: enter 0 or more/);
  f.value='2,50';node('#bg-save').click();await tick();assert.deepEqual(posts.pop(),['/api/budget/caps',{perRun:2.5,perDay:30}],'2,50 is two and a half');
  f.value='';node('#bg-perDay').value='25';node('#bg-save').click();await tick();
  assert.deepEqual(posts,[['/api/budget/caps',{perRun:null}]],'a really empty field is still no limit (here: back to the default, which is none)');
 }
 // ---- the answer to SAVE LIMITS stands under the button, often below the window's edge: seen either way; a number that is not in force never reads "set by you" (12-24) ----
 {
  const envDefaults={perRun:0,perAgent:0,perDay:25,global:0},st={caps:{...envDefaults,perRun:2},saved:{perRun:2},envDefaults,spentToday:0,lifetime:0,runs:0,accounting:{complete:true,durable:true}};
  let ok=false;const {node}=harness(st,()=>ok?{...st,caps:{...envDefaults,perRun:5},saved:{perRun:5}}:{error:'Spending limit changes could not be confirmed on disk. Try saving again.'},()=>ok);
  const msg=node('#budget-msg'),seen=[];msg.scrollIntoView=o=>seen.push([msg.textContent,o.block]);await tick();
  const f=node('#bg-perRun'),whose=node('#bg-src-perRun');assert.equal(whose.textContent,'· set by you');
  f.value='5';f.input();assert.equal(whose.textContent,'· not saved','a typed number is not in force yet');
  node('#bg-save').click();await tick();
  assert.deepEqual(seen.pop(),['Spending limit changes could not be confirmed on disk. Try saving again.','nearest'],'the refusal of the station is brought into view');
  assert.deepEqual([f.value,whose.textContent],['5','· not saved'],'refused: the field does not call that number yours');
  f.value='2';f.input();assert.equal(whose.textContent,'· set by you','the limit in force typed back is yours again');
  harness.reread.length=0;
  ok=true;f.value='5';f.input();node('#bg-save').click();await tick();
  assert.deepEqual(harness.reread,['cron'],'schedules that waited for the limits are read again at once');
  assert.deepEqual(seen.pop(),['✓ limits saved & applied','nearest'],'and so is the yes');assert.equal(whose.textContent,'· set by you');
 }
 // ---- saved limits that could not be read (12-24): said on top of the page, with both ways on; NEEDS YOU holds it until limits are saved ----
 {
  const envDefaults={perRun:0,perAgent:0,perDay:25,global:0},st={caps:envDefaults,saved:{},envDefaults,capsLost:true,spentToday:0,lifetime:0,runs:0,accounting:{complete:true,durable:true}};
  const bell=[];global.StationUI={waitingNotifKeys:k=>bell.filter(n=>n.key===k&&!n.done),notify:(text,cls,cat,o)=>bell.push({text,...o}),settleNotifs:k=>bell.forEach(n=>{if(n.key===k)n.done=true;})};
  EasyUsage=require('../frontend/app/easy-usage.js');
  const {node}=harness(st,()=>({...st,capsLost:false}));await tick();
  const line=node('#budget-pools').children[0];
  assert.match(line.textContent,/^Your saved spending limits could not be read\. The limits below are the built-in ones/);assert.match(line.textContent,/a chat goes on with them\. Paid workflows, and all paid work that starts by itself .*, wait until you set your limits again, or press RESET TO DEFAULTS to keep these\.$/);
  assert.equal(node('#bg-reset').style.display,'','RESET TO DEFAULTS is there, though nothing is saved');
  assert.deepEqual(bell.map(n=>[n.kind,n.go.section,!!n.done]),[['needs','budget',false]],'one line in NEEDS YOU, and it opens USAGE');assert.match(bell[0].text,/could not be read\. Set them again in SETTINGS › USAGE\. Until then, paid workflows and all paid work that starts by itself wait\. A chat goes on\.$/);
  node('#bg-save').click();await tick();assert.match(node('#budget-msg').textContent,/^Nothing was saved: type your limits first, or press RESET TO DEFAULTS/,'SAVE LIMITS over untouched built-in figures says what to do, not "no changes"');
  EasyUsage.limitsLost(st);assert.equal(bell.length,1,'said once while it waits');
  node('#bg-reset').click();await tick();
  assert.deepEqual([node('#budget-pools').children.length,node('#bg-reset').style.display,bell[0].done],[0,'none',true],'the built-in ones are chosen: nothing is left to say');
  EasyUsage=undefined;delete global.StationUI;
 }
 // ---- one agent at its own limit has a line too, without a RESUME: the field on this page raises it ----
 {
  const envDefaults={perRun:0,perAgent:1,perDay:25,global:0},st={caps:envDefaults,saved:{perAgent:1},envDefaults,spentToday:1.2,lifetime:2.1,runs:3,accounting:{complete:true,durable:true},agentsAtCap:[{agentId:'nova',usd:1.2,cap:1},{agentId:'gone',usd:9,cap:1}]};
  const {node}=harness(st);await tick();
  const lines=node('#budget-pools').children;assert.equal(lines.length,1,'an agent no longer on the station has no line');
  assert.match(lines[0].innerHTML,/PER AGENT CAP HIT — NOVA used <b>\$1\.2<\/b> of <b>\$1<\/b>\. It starts no new paid runs until you raise PER AGENT, or set it to 0/);
 }
 // ---- SPEND-1/2: the copy names the cause; interrupted runs are listed and settled only by the Commander ----
 {
  const base={caps:{perRun:0,perAgent:0,perDay:75,global:0},saved:{perDay:75},envDefaults:{perRun:0,perAgent:0,perDay:25,global:0},spentToday:null,lifetime:null,runs:null};
  const settledReply={...base,spentToday:1.62,lifetime:3,runs:4,unsettled:[],atLeast:null,accounting:{complete:true,durable:true,readError:null,writeError:null}};
  const st={...base,accounting:{complete:false,durable:true,readError:'UNSETTLED_SPEND',writeError:null,unsettledRuns:2},atLeast:{today:1.2,lifetime:2.6,runs:3},
   unsettled:[{runId:'r1',agentId:'agent',ts:Date.now(),title:'Fix the build',provider:'openrouter',model:'test/m',runCapUsd:0.5},{runId:'r2',agentId:'scout',ts:null,title:'',provider:null,model:null,runCapUsd:null}]};
  const {node,posts}=harness(st,(u)=>u==='/api/budget/settle'?settledReply:st);await tick();
  const line=node('#budget-spend').textContent;
  assert.match(line,/unavailable/);assert.match(line,/2 interrupted runs/);assert.match(line,/At least \$1\.2 today/);
  assert.doesNotMatch(line,/Restore the ledger|Restart StarNet|\$0(?!\.)/,'never the old advice, never a guessed $0');
  const rows=node('#budget-unsettled').children;assert.equal(rows.length,2,'one row per interrupted run');
  const [r1,r2]=rows;
  assert.equal(r1.className,'set-row bg-unsettled');assert.match(r1.textContent,/INTERRUPTED — Fix the build/);assert.match(r1.attrs['data-tip'],/openrouter · test\/m/);
  assert.match(r2.textContent,/scout · time unknown/,'no title falls back to the agent; no time is said plainly');
  const [,usd1,settle1,count1]=r1.children;
  assert.equal(r2.children.length,3,'no recorded per-run limit -> no COUNT AS key');
  assert.equal(count1.textContent,'COUNT AS $0.5');assert.ok(count1.attrs['data-tip']&&!count1.title,'explanation in data-tip, no title=');
  assert.match(usd1.className,/key-input/);assert.match(settle1.className,/\bbb\b/);
  usd1.value='-1';settle1.click();await tick();assert.equal(posts.length,0,'a negative charge is refused before posting');assert.match(node('#budget-act-msg').textContent,/number/);assert.equal(node('#budget-msg').textContent||'','','a SETTLE refusal is never written inside the closed SPENDING LIMITS card');
  usd1.value='';settle1.click();await tick();assert.equal(posts.length,0,'a blank is not $0');
  count1.click();await tick();
  assert.deepEqual(posts[0],['/api/budget/settle',{runId:'r1',mode:'limit'}],'COUNT AS posts the limit mode, never a client-computed figure');
  assert.equal(node('#budget-unsettled').children.length,0,'the server truth repaints: settled rows vanish');assert.match(node('#budget-act-msg').textContent,/settled/);
  const h2=harness(st,()=>settledReply);await tick();
  const [, usd, settle]=h2.node('#budget-unsettled').children[1].children;
  usd.value='0.42';settle.click();await tick();
  assert.deepEqual(h2.posts[0],['/api/budget/settle',{runId:'r2',usd:0.42}],'SETTLE posts exactly what the Commander entered');
  // a FAILED settle still changed the server (the run is dropped; accounting turns into a write error): the panel re-reads
  // /api/budget/status, so the stale row vanishes and the spend line says the write-error truth
  let server=st;
  const failed={...base,unsettled:[st.unsettled[1]],atLeast:null,accounting:{complete:true,durable:false,readError:null,writeError:'settle_write_failed'}};
  const h3=harness(()=>server,(u)=>{if(u==='/api/budget/settle'){server=failed;return {error:'the settlement could not be saved to disk — restart StarNet to recover it',code:'spend_history_unavailable'};}return st;},u=>u!=='/api/budget/settle');
  await tick();assert.equal(h3.gets.length,1);
  const [, , , count3]=h3.node('#budget-unsettled').children[0].children;
  count3.click();await tick();await tick();
  assert.deepEqual(h3.posts[0],['/api/budget/settle',{runId:'r1',mode:'limit'}]);
  assert.equal(h3.gets.length,2,'a failed settle re-reads /api/budget/status');
  assert.match(h3.node('#budget-act-msg').textContent,/could not be saved/,'the server reason stays on screen');
  assert.equal(h3.node('#budget-unsettled').children.length,1,'the dropped run is no longer offered for a second booking');
  assert.match(h3.node('#budget-spend').textContent,/Restart StarNet/,'the spend line shows the write-error copy');
  // a 404 (settled elsewhere / gone) repaints the same way
  server=st;
  const h4=harness(()=>server,(u)=>{if(u==='/api/budget/settle'){server=settledReply;return {error:'that run has no unsettled spend',code:'not_unsettled'};}return st;},u=>u!=='/api/budget/settle');
  await tick();
  h4.node('#budget-unsettled').children[0].children[3].click();await tick();await tick();
  assert.equal(h4.gets.length,2);assert.equal(h4.node('#budget-unsettled').children.length,0);assert.match(h4.node('#budget-act-msg').textContent,/no unsettled spend/);
 }
 for(const [acc,re,not] of [[{complete:true,durable:false,writeError:'ENOSPC'},/Restart StarNet/,/Settle/],[{complete:false,durable:true,readError:'SPEND_RECEIPT_CONFLICT'},/could not be read/,/Settle/]]){
  const {node}=harness({caps:{perRun:0,perAgent:0,perDay:25,global:0},saved:{},envDefaults:{perRun:0,perAgent:0,perDay:25,global:0},spentToday:null,accounting:acc,unsettled:[]});await tick();
  assert.match(node('#budget-spend').textContent,/unavailable/);assert.match(node('#budget-spend').textContent,re);assert.doesNotMatch(node('#budget-spend').textContent,not);
  assert.equal(node('#budget-unsettled').children.length,0);
 }
 console.log('budget limits: SAVE posts only changes, default-retype clears, cause-specific copy, interrupted-run SETTLE and COUNT AS PASS');
})().catch(e=>{console.error(e);process.exitCode=1;});
