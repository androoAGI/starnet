'use strict';
const fs=require('fs'),A=require('./_assert');
const src=fs.readFileSync(require.resolve('../frontend/app/app.js'),'utf8');
const fn=A.fnBody(src,'async function onWakeAttempt(');
async function attempt({stored=false,connected=true,typed='',provider='openai',wireOk=false,resume=false}={}){
 const elements={};for(const id of ['in-name','connect-msg','in-base-url','in-model','in-key'])elements[id]={textContent:'',value:id==='in-model'?'gpt-5.5':id==='in-key'?typed:id==='in-base-url'?'http://127.0.0.1:11434/v1':'',innerHTML:''};
 elements['connect-msg'].textContent='could not start — provider rejected this key (HTTP 401)';
 const seen={calls:0,provider:null,storedWrites:0,balanceChecks:0};
 const saved={prov:'starnet',agent:{id:'agent',model:'old-model',provider:'starnet',purpose:'Keep my mission',onboarded:true},agents:[{id:'worker',provider:'anthropic'}],station:{marker:'keep layout'}};
 const Harness={refreshProviderReadiness:async()=>{},readiness:()=>({unattendedReady:true}),configured:()=>true,hasStoredCredential:()=>stored,setModel:m=>{seen.model=m},getProv:()=>seen.provider,getModel:()=>seen.model,setTotals:()=>{},setBaseUrl:async b=>{seen.baseUrl=b},setProv:p=>{seen.provider=p},validateAndSetKey:async()=>{seen.storedWrites++;seen.during=[elements['connect-msg'].textContent,seen.busy]}};
 const run=Function('Harness','elements','seen','connected','provider','wireOk','resume','saved',`const el=id=>elements[id],SFX={boot(){},open(){}},stop=k=>{(seen.stopped=seen.stopped||[]).push(k)},stopCodexPoll=()=>stop('sign-in'),stopStarnetLinkPoll=()=>stop('link'),stopStarnetBalancePoll=()=>stop('balance'),stopAllOAuthPolls=()=>{},providerNeedsBaseUrl=p=>p==='custom',isOAuthProviderId=()=>false,providerNeedsKey=()=>true,providerSignupUrl=()=> 'https://example.invalid',providerLabel=()=> 'OpenAI',esc=x=>x,wakeBtnBusy=b=>{seen.busy=b};let pickedProvider=provider,codexConnected=connected,prefilledKey='',keyOverwriteConfirmed=false,resumingSaved=resume?saved:null;
 let agent,pendingStationDoc,pendingStationStats,pendingGrowthSyncAt,pendingRatingSyncAt,pendingProfile,pendingWorkSignal,pendingDossier;
 const agentDocs=()=>{},stripLegacyVoiceBlock=()=>{},stripLegacySoloClause=()=>{},composeSystemPrompt=()=>'',registerHero=()=>{},rehydrateRoster=()=>{},recomposeOrchestrators=()=>{},Workstreams={init(){}},armHistoryHydration=()=>{},enterGame=()=>{seen.entered=true},persist=()=>{seen.saved=structuredClone(saved)};
 const refreshStarnetGenesisStatus=async()=>{seen.balanceChecks++;return {answered:true,linked:true,balanceUsd:0}};
 ${A.fnBody(src,'function savedStationProv(')}
 ${A.fnBody(src,'function savedStationEffort(')}
 ${A.fnBody(src,'function resumeInto(')}
 const preflightWire=async()=>{seen.calls++;return{ok:wireOk,why:'test transport sentinel'}};const saveWakeDraft=()=>{seen.drafts=(seen.drafts||0)+1},clearWakeDraft=()=>{};${fn}\nreturn onWakeAttempt();`);
 await run(Harness,elements,seen,connected,provider,wireOk,resume,saved);seen.original=saved;return{...seen,message:elements['connect-msg'].innerHTML||elements['connect-msg'].textContent};
}
(async()=>{
 let r=await attempt();A.eq(r.provider,'codex','DEV configured=true cannot override a real ChatGPT sign-in');A.eq(r.calls,1,'selected ChatGPT path reaches preflight');A.eq(r.model,'gpt-5.5','selected model is preserved');
 A.ok(r.message.includes('(via your ChatGPT sign-in)'),'a dead wire names the door it rode');
 // 2026-09-16 customer report: a key merely STORED in the keychain must not outrank a LIVE ChatGPT sign-in with a
 // blank key field — the create screen has no control to remove a stored key, so the stored-key route stranded a
 // Plus subscriber at WAKE with an API 429 they could never clear. Ambient loses to the visible green card.
 r=await attempt({stored:true});A.eq(r.provider,'codex','a stored API key does not outrank a live ChatGPT sign-in');A.eq(r.storedWrites,0,'no key write on the sign-in path');
 r=await attempt({stored:true,connected:false});A.eq(r.provider,'openai','with no sign-in the stored API key still carries the wake');A.eq(r.calls,1,'stored key reaches preflight');A.ok(r.message.includes('(via the OpenAI API key stored on this station)'),'a dead wire on the stored key says so');
 r=await attempt({typed:'test-only-placeholder'});A.eq(r.provider,'openai','an explicitly typed key wins');
 A.eq(r.during,['',true],'while a corrected key is checked the last refusal is gone and WAKE shows that it works (12-24)');A.eq(r.storedWrites,1,'typed key uses validation path');A.ok(r.message.includes('(via the OpenAI API key you typed)'),'a dead wire on a typed key says so');
 r=await attempt({stored:true,typed:'test-only-placeholder'});A.eq(r.provider,'openai','a typed key wins even over a sign-in');
 r=await attempt({connected:false});A.eq(r.calls,0,'no actual credential stops before a doomed request');A.ok(r.message.includes('sign in with ChatGPT'),'missing credential gives actionable setup guidance');
 r=await attempt({provider:'openrouter',stored:true});A.eq(r.provider,'openrouter','server-held key from the actual DEV provider remains valid');
 // Issue #6: the real resume function must not restore the old managed provider.
 for(const [provider,connected,expected] of [['openrouter',false,'openrouter'],['custom',false,'custom'],['openai',true,'codex']]) {
  r=await attempt({provider,connected,stored:true,wireOk:true,resume:true});
  A.ok(r.entered,'a proven replacement provider resumes the station: '+provider);
  A.eq(r.provider,expected,'resume keeps the provider that passed preflight: '+provider);
  A.eq(r.saved.prov,expected,'the new provider survives persistence: '+provider);
  A.eq(r.saved.agent.provider,expected,'refocusing the hero retains the new provider: '+provider);
  A.eq(r.saved.agent.model,'gpt-5.5','the proven model survives resume');
  A.eq(r.saved.agent.purpose,'Keep my mission','mission preserved');
  A.eq(r.saved.agents,[{id:'worker',provider:'anthropic'}],'specialist pins stay unchanged');
  A.eq(r.saved.station,{marker:'keep layout'},'station layout preserved');
  A.eq(r.balanceChecks,0,'BYOK/subscription resume does not consult managed credits');
  A.eq(r.stopped,['sign-in','link','balance'],'entering the station ends every code still waiting: '+provider);
 }
 r=await attempt({provider:'openrouter',connected:false,stored:true,resume:true});
 A.ok(!r.entered,'failed preflight does not enter the station');
 A.eq(r.original.prov,'starnet','failed preflight does not rewrite saved provider');
 A.eq(r.original.agent.provider,'starnet','failed preflight preserves hero pin');
 r=await attempt({provider:'starnet',wireOk:true,resume:true});
 A.eq(r.calls,0,'actual managed resume with zero balance remains gated');
 A.eq(r.original.prov,'starnet','a denied managed resume leaves the save intact');
 // A WAKE pressed while a sign-in or link code still waits (12-24): it is refused, the code stays on the screen, and the page must go on
 // asking whether it was approved. It stopped for good: the station was signed in, or the account linked, and the page never said so.
 for(const [how,opts] of [['no key and no sign-in',{connected:false}],['a silent model',{}],['an account with no credits',{provider:'starnet'}]]) {
  r=await attempt(opts);
  A.ok(!r.entered&&r.message,'refused with a reason: '+how);
  A.eq(r.stopped,undefined,'a refused WAKE goes on waiting for the code on the screen: '+how);
 }
 // Another card is picked while the key of the last one is checked (12-24): the answer, good or bad, belongs to the card it was
 // pressed on. The new card shows no refusal it never asked for, its WAKE can be pressed at once, and nothing goes to the old pick.
 for(const how of ['refused','accepted, station says no','accepted, model silent']) {
  const at='another card during the check, '+how+': ',els={},waits=[],seen={prov:null,wire:0,drafts:0};
  const node=id=>els[id]||(els[id]={id,textContent:id==='btn-wake'?'WAKE':'',innerHTML:'',className:'',dataset:{},disabled:false,value:id==='in-model'?'model-a':id==='in-key'?'test-only-placeholder':'',querySelector:()=>null});
  const pick=src.slice(src.indexOf('  function selectProviderUI(p) {'),src.indexOf("    document.querySelectorAll('.provider-row .prov').forEach"))+'}';
  const Harness={validateAndSetKey:()=>new Promise((ok,no)=>waits.push(()=>how==='refused'?no(Error('provider rejected this key (HTTP 401)')):ok({}))),hasStoredCredential:()=>false,setModel(){},setProv:p=>{seen.prov=p},getProv:()=>seen.prov,
   refreshProviderReadiness:async()=>{},readiness:()=>({unattendedReady:how!=='accepted, station says no',reason:'credential missing'})};
  const w=Function('Harness','el','seen',`const SFX={boot(){}},stopCodexPoll=()=>{},stopStarnetLinkPoll=()=>{},stopStarnetBalancePoll=()=>{},stopAllOAuthPolls=()=>{},providerNeedsBaseUrl=()=>false,isOAuthProviderId=()=>false,providerNeedsKey=()=>true,providerSignupUrl=()=>'https://example.invalid',providerLabel=p=>p,esc=x=>x,normalizeProviderId=p=>p,onChatGPT=()=>false,modelsReadable=()=>false,saveWakeDraft=()=>{},clearWakeDraft=()=>{seen.drafts++},paintResumeBanner=()=>{},refusedPageLine=()=>'',preflightWire=async()=>{seen.wire++;return {ok:false,why:'silent'}};
   let pickedProvider='openrouter',codexConnected=false,prefilledKey='',keyOverwriteConfirmed=false,resumingSaved=null,waking=false,restoring=false,resumeWatch=0,doorSeq=0,genesisModels=[],genesisOffline=false;
   ${pick}
   ${A.fnBody(src,'function wakeBtnBusy(')}
   ${A.fnBody(src,'async function onWake(')}
   ${fn}
   return {onWake,selectProviderUI};`)(Harness,node,seen);
  const settle=async()=>{for(let i=0;i<12;i++)await new Promise(setImmediate);},msg=()=>node('connect-msg').textContent;
  const first=w.onWake();await settle();A.ok(node('btn-wake').disabled,at+'WAKE shows that it works');
  w.selectProviderUI('anthropic');A.eq([msg(),node('btn-wake').disabled,node('btn-wake').textContent],['',false,'WAKE'],at+'the new card starts clean');
  node('in-key').value='';await w.onWake();const own=msg();A.ok(/enter your anthropic API key/.test(node('connect-msg').innerHTML),at+'its own WAKE answers for itself');
  waits.shift()();await first;await settle();
  A.eq([msg(),seen.prov,seen.wire,node('btn-wake').disabled],[own,null,0,false],at+'the late answer says nothing here, picks nothing and calls no model');
  // the same card pressed again is no change: its check goes on and its answer is shown
  node('in-key').value='test-only-placeholder';const again=w.onWake();await settle();w.selectProviderUI('anthropic');A.ok(node('btn-wake').disabled,at+'the same card again keeps the check');
  waits.shift()();await again;A.ok(/rejected this key|credential missing|silent/.test(msg()),at+'and its answer is shown: '+msg());A.eq(node('btn-wake').disabled,false,at+'then WAKE is free');
 }
 A.report('genesis-wake-credential');
})().catch(e=>{console.error(e);process.exitCode=1});
