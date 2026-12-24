'use strict';
const { readSidecarSource } = require('./helpers/source');
const assert = require('node:assert/strict');
const {AutonomyStore: S} = require('../frontend/app/autonomystore.js');
global.Autonomy = require('../frontend/app/autonomy.js');
const mem = {};
global.localStorage = {getItem:k=>mem[k]||null,setItem:(k,v)=>{mem[k]=v;},removeItem:k=>{delete mem[k];}};
const key='starnet.autonomy.v1';
let server=Autonomy.fresh(), fail=false, malformed=false, hold=null;
const calls=[];
global.fetch=async(url,opts)=>{
  const body=opts.body?JSON.parse(opts.body):null;calls.push(body);
  if(body&&hold)await hold;
  if(body&&fail)return {ok:false,json:async()=>({ok:false,error:'disk full'})};
  if(body&&malformed)return {ok:true,json:async()=>({})};
  if(body)server=Autonomy.normalize(body.posture);
  return {ok:true,json:async()=>({ok:true,summary:Autonomy.summary(server)})};
};
(async()=>{
  mem[key]=JSON.stringify({initiative:'free',reach:'reach',leashPerDay:12});
  await S.init();assert.equal(S.get().initiative,'propose','a new station reads the server default: propose, never act');assert.ok(calls.every(x=>x===null),'boot is read-only');
  assert.equal((await S.applyPreset('build')).ok,true);assert.equal(S.get().initiative,'leash');assert.equal(calls.at(-1).resumeHalt,true);
  assert.equal(JSON.parse(mem[key]).initiative,'leash');
  fail=true;assert.equal((await S.setInitiative('wait')).ok,false);assert.equal(S.get().initiative,'leash');assert.match(S.status().error,/disk full/);
  fail=false;malformed=true;assert.equal((await S.setReach('reach')).ok,false);assert.equal(S.get().reach,'sandbox');malformed=false;
  let release;hold=new Promise(r=>release=r);
  const first=S.setReach('observe'),second=S.setLeash(7);
  await new Promise(r=>setImmediate(r));assert.equal(S.status().pending,true);assert.equal(S.get().reach,'sandbox','pending value is not current');
  release();await Promise.all([first,second]);hold=null;
  assert.equal(server.reach,'observe');assert.equal(server.leashPerDay,7);assert.equal(S.status().pending,false);
  const original=global.fetch;
  global.fetch=async(url,opts)=>{if(opts.body){server=Autonomy.normalize(JSON.parse(opts.body).posture);throw new Error('ack lost');}return original(url,opts);};
  assert.equal((await S.setInitiative('free')).ok,false);assert.equal(S.get().initiative,'free','lost ack reconciles committed state');
  global.fetch=original;
  await S.importState({initiative:'wait',reach:'sandbox',leashPerDay:4});assert.equal(calls.at(-1).resumeHalt,false);
  server={initiative:'leash',reach:'observe',leashPerDay:6};mem[key]='broken';await S.init();assert.equal(S.get().leashPerDay,6,'reload uses server despite missing cache');
  global.fetch=async()=>{throw new Error('offline');};await S.refresh();assert.equal(S.status().loaded,false);assert.match(S.status().error,/offline/);
  global.fetch=original;await S.refresh();assert.equal(S.status().loaded,true);assert.equal(S.status().error,'');
  // ONE SLOW ANSWER (12-24): the page said "signal is aborted without reason" and stayed "Unavailable" until SYSTEM was closed
  const EasyPanel=require('../frontend/app/easypanel.js'),realTimeout=global.setTimeout,realInterval=global.setInterval,realClear=global.clearInterval;
  let tick=null,stopped=0,visible=true,asked=0,painted=0,answers=false;
  global.setInterval=fn=>{tick=fn;return 7;};global.clearInterval=()=>{stopped++;};
  global.setTimeout=(fn,ms)=>realTimeout(fn,ms>=1000?1:ms);   // the station's 15 seconds pass at once
  const slow=(url,opts)=>new Promise((res,rej)=>opts.signal.addEventListener('abort',()=>rej(opts.signal.reason)));
  global.fetch=(url,opts)=>{asked++;return answers?original(url,opts):slow(url,opts);};
  const settle=async()=>{for(let i=0;i<60;i++)await new Promise(r=>realTimeout(r,1));};
  const line={dataset:{},textContent:''},limits={textContent:''},el={isConnected:true,getClientRects:()=>visible?[1]:[]};
  const paint=()=>{painted++;EasyPanel.autonomySummary(line,limits,S.summary(),S.status(),S.describe());};
  await S.watch(el,paint);
  assert.equal(line.textContent,'The autonomy settings could not be read. The station did not answer in time. StarNet asks again by itself.','a slow answer is said in plain words');
  assert.equal(limits.textContent,'Unavailable','and no value is shown that could not be read');
  asked=0;tick();tick();assert.equal(asked,0);tick();await settle();assert.equal(asked,1,'on the screen it asks again every few seconds');
  assert.equal(limits.textContent,'Unavailable');
  asked=0;visible=false;for(let i=0;i<9;i++)tick();assert.equal(asked,0,'out of sight it does not ask');
  answers=true;visible=true;tick();await settle();assert.equal(asked,1,'opened again: it asks at once');
  assert.equal(S.status().error,'');assert.notEqual(limits.textContent,'Unavailable','and the page is right by itself');assert.doesNotMatch(line.textContent,/did not answer/);
  asked=0;for(let i=0;i<9;i++)tick();await settle();assert.equal(asked,0,'with its answer it is quiet');
  answers=false;fail=true;const lostWrite=await S.setLeash(3);fail=false;assert.equal(lostWrite.ok,false);assert.match(S.status().error,/^This change could not be confirmed\. /);
  answers=true;tick();tick();tick();await settle();assert.equal(S.status().loaded,true);assert.match(S.status().error,/^This change could not be confirmed\. /,'a read that works never takes back what was said about a lost change');
  global.fetch=async()=>{throw new TypeError('Failed to fetch');};await S.refresh();assert.match(S.status().error,/^The autonomy settings could not be read\. The station did not answer\.$/);
  global.fetch=async()=>({ok:true,json:async()=>JSON.parse('<')});await S.refresh();assert.doesNotMatch(S.status().error,/JSON|token/);
  el.isConnected=false;tick();assert.equal(stopped,1,'a closed page stops asking');
  global.setTimeout=realTimeout;global.setInterval=realInterval;global.clearInterval=realClear;global.fetch=original;await S.refresh();assert.equal(S.status().error,'');
  let emitted=0;global.U={bus:{emit:()=>emitted++}};await S.setLeash(12);assert.equal(emitted,0);
  fail=true;assert.equal((await S.reset()).ok,false);assert.equal(S.get().initiative,server.initiative);
  fail=false;await S.reset();assert.equal(mem[key],undefined);assert.equal(S.get().initiative,'propose');assert.equal(server.initiative,'propose','reset returns to the new-station default');assert.equal(calls.at(-1).resumeHalt,false);
  // org P06: REACH and PACE never lift an E-STOP halt (resumeHalt:false); the ON ITS OWN rungs (setInitiative /
  // applyPreset) still do. A write the route says LIFTED a halt (haltLifted) tells the Commander; one that lifted
  // nothing says nothing — the notice keys on the route's proof, never on the request.
  await S.setReach('reach');assert.equal(calls.at(-1).resumeHalt,false,'REACH never lifts a halt');
  await S.setLeash(5);assert.equal(calls.at(-1).resumeHalt,false,'PACE never lifts a halt');
  await S.setInitiative('leash');assert.equal(calls.at(-1).resumeHalt,true,'an ON ITS OWN rung is still a stated lift');
  const notes=[];global.StationUI={notify:(m,k)=>notes.push([m,k])};
  const plain=global.fetch;let lifted=false;
  // the route's halt picture AFTER the write (org P06 wiring): haltStatus() + cronArmed; default = everything lifted, scheduler armed
  const picture=(o={})=>({halted:!!(o.cron||o.nightshift||o.loops),subsystems:{cron:{halted:!!o.cron},nightshift:{halted:!!o.nightshift},loops:{halted:!!o.loops},overseer:{halted:!!o.loops,error:''}}});
  let after={halt:picture(),cronArmed:true};
  global.fetch=async(url,opts)=>{const r=await plain(url,opts);if(!opts.body||!lifted)return r;const j=await r.json();return {ok:true,json:async()=>Object.assign({},j,{haltLifted:true},after)};};
  let res=await S.setInitiative('free');assert.equal(res.haltLifted,false);assert.equal(notes.length,0,'no halt lifted → no notice');
  lifted=true;res=await S.applyPreset('build');assert.equal(res.haltLifted,true);
  assert.deepEqual(notes,[['AUTOMATION RESUMED: schedules and away work will run again','good']],'a lifted halt says Automation resumed');
  // a lift that saved a rung where nothing acts unattended (WAIT / SUGGEST) never promises away work (P06 review)
  global.StationUI.initiativeLabel=id=>({wait:'WAIT',propose:'SUGGEST'})[id]||id;
  notes.length=0;await S.setInitiative('wait');await S.applyPreset('suggest');
  assert.deepEqual(notes,[['E-STOP LIFTED: schedules can run again; away work stays off while ON ITS OWN is WAIT','good'],['E-STOP LIFTED: schedules can run again; away work stays off while ON ITS OWN is SUGGEST','good']],'a lift at WAIT or SUGGEST is headed by what the route proved (the E-STOP lifted), never RESUMED over away work that stays off');
  // org P06 wiring: the dial lifts only cron + night shift; goal loops stay E-STOPped until RESUME AUTOMATION. A lift that
  // left loops halted never says RESUMED / LIFTED, and names where the rest lifts.
  global.StationUI.initiativeLabel=id=>({wait:'WAIT',propose:'SUGGEST',leash:'SMALL JOBS',free:'FREE'})[id]||id;
  notes.length=0;after={halt:picture({loops:true}),cronArmed:true};await S.setInitiative('leash');await S.setInitiative('wait');
  assert.deepEqual(notes,[['E-STOP PARTLY LIFTED: schedules can run again; away work can run again; goal loops stay paused — RESUME AUTOMATION in the top bar','good'],['E-STOP PARTLY LIFTED: schedules can run again; away work stays off while ON ITS OWN is WAIT; goal loops stay paused — RESUME AUTOMATION in the top bar','good']],'loops still halted → PARTLY LIFTED + the top-bar door, never AUTOMATION RESUMED');
  // a cleared cron halt flag is not an armed scheduler: with scheduling switched off the receipt never promises schedules
  notes.length=0;after={halt:picture(),cronArmed:false};await S.setInitiative('free');await S.setInitiative('propose');
  assert.deepEqual(notes,[['AUTOMATION RESUMED: away work can run again','good'],['E-STOP LIFTED: away work stays off while ON ITS OWN is SUGGEST','good']],'cron unarmed → no "schedules can run" claim');
  // no halt picture (read-back failed) → claim nothing beyond the saved lift
  notes.length=0;after={halt:null,cronArmed:true};await S.setInitiative('free');
  assert.deepEqual(notes,[['E-STOP LIFT SAVED: the rest of the pause could not be checked — see RESUME AUTOMATION in the top bar','good']],'unknown halt picture → no RESUMED headline');
  global.fetch=plain;delete global.StationUI;
  // the route's haltLifted is TRUE only when this write cleared a standing halt (nightshift halted, or liftCronHalt() lifted one)
  const idx=readSidecarSource();
  assert.match(idx,/if \(resumeRequested && nightshift\.isHalted\(nightshiftState\)\) \{ saveNightshiftState\(nightshift\.clearHalt\(nightshiftState, Date\.now\(\)\)\); haltLifted = true; \}/,'nightshift lift sets haltLifted after the save');
  assert.match(idx,/if \(resumeRequested && liftCronHalt\(\)\) haltLifted = true;/,'cron lift sets haltLifted only when liftCronHalt lifted one');
  assert.match(idx,/resumeRequested: resumeRequested, haltLifted: haltLifted, halt: haltAfter, cronArmed: !!cronArmed,/,'the posture route reports haltLifted + the halt picture after the write + cronArmed (additive)');
  assert.match(idx,/try \{ haltAfter = haltStatus\(\); \}/,'the halt picture is the same haltStatus() GET /api/halt serves');
  console.log('autonomystore.test: PASS (confirmed writes, failures, serialization, lost ack, reload, recovery, halt-lift receipt)');
})().catch(e=>{console.error(e);process.exitCode=1;});
